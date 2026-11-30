/** Prepare one service request: its context, its requirement runtime and its observer events. @module */
import * as fault from '@okikio/result/fault';
import * as effect from '@okikio/capability/effect';
import * as http from '../http/mod.ts';
import * as context from '@okikio/context';
import type { Context, Owned } from '@okikio/context';
import type { MiddlewareContextDefinition, MiddlewareContextValue } from '@okikio/server/middleware';
import * as requestWire from '@okikio/http/request';
import * as requirements from '@okikio/capability/requirement';
import type {
	CreateServiceOptions,
	EffectiveServiceOperation,
	ServiceContextStore,
	ServiceExecutionContext,
	ServiceObserverDefinition,
	ServiceObserverEvent,
	ServiceObserverEventKind,
	ServiceObserverHandler,
	ServiceRequestValues,
	ServiceRuntimeRoute,
} from './types.ts';

/** Share immutable fallback configuration while every request retains its own requirement scope. @internal */
const DefaultRequirementRuntime = Object.freeze(
	{
		interpreters: Object.freeze({}),
		unknown: 'reject',
	} satisfies requirements.RequirementRuntime,
);

/** Order routes for adapters whose router resolves handlers by registration order. @internal */
export function compareServiceRoutes(
	left: ServiceRuntimeRoute,
	right: ServiceRuntimeRoute,
): number {
	const path = http.comparePaths(left.path, right.path);
	if (path !== 0) return -path;
	if (left.path === right.path) {
		if (left.method === 'HEAD' && right.method === 'GET') return -1;
		if (left.method === 'GET' && right.method === 'HEAD') return 1;
	}
	return 0;
}

/**
 * Stop waiting when cancellation wins while observing both eventual outcomes of the work Promise.
 * This race does not stop or join arbitrary handler work; cooperative work must use the request context.
 *
 * @internal
 */
export async function raceWithSignal<Result>(promise: Promise<Result>, signal: AbortSignal): Promise<Result> {
	return await new Promise<Result>((resolve, reject) => {
		let settled = false;
		const finish = (callback: () => void): void => {
			if (settled) return;
			settled = true;
			signal.removeEventListener('abort', onAbort);
			callback();
		};
		const onAbort = (): void => finish(() => reject(cancellationReason(signal)));
		// Observe work even when cancellation was visible before the race began.
		promise.then(
			(value) => finish(() => resolve(value)),
			(error) => finish(() => reject(error)),
		);
		if (signal.aborted) onAbort();
		else signal.addEventListener('abort', onAbort, { once: true });
	});
}

/**
 * Preserve Error cancellation identity; wrap other JavaScript reasons in the Context cancellation error.
 *
 * @internal
 */
function cancellationReason(signal: AbortSignal): Error {
	const reason = signal.reason;
	if (reason instanceof Error) return reason;
	return new context.ContextCancelledError(reason);
}

/** Request state prepared before the compiled middleware and handler pipeline starts. @internal */
export interface PreparedServiceRequestType {
	readonly requestId: string;
	readonly traceId: string;
	readonly spanId: string;
	readonly requestContext: Owned;
	readonly requestRequirements: ServiceExecutionContext;
	readonly values: ServiceContextStore;
}

/** Setup error that preserves a request ID when correlation succeeded before setup failed. @internal */
export class ServiceRequestSetupError extends Error {
	readonly correlation: Readonly<{ readonly requestId?: string; readonly traceId?: string; readonly spanId?: string }>;

	/** Keep correlation fields already established before setup failed, while retaining the original cause. */
	constructor(
		cause: Error,
		correlation: Readonly<{ readonly requestId?: string; readonly traceId?: string; readonly spanId?: string }> = Object
			.freeze({}),
	) {
		super('Service request setup failed.', { cause });
		this.name = 'ServiceRequestSetupError';
		this.correlation = Object.freeze({ ...correlation });
	}

	/** Supply the known request ID to error reporting even though no complete request context was created. */
	get requestId(): string | undefined {
		return this.correlation.requestId;
	}
}

/** Prepare request-local context and requirements, releasing partial ownership if setup fails. @internal */
export async function prepareRequest<Host extends object, Values extends ServiceRequestValues>(
	operation: EffectiveServiceOperation,
	request: Request,
	serviceContext: Context,
	options: CreateServiceOptions<Host, Values>,
): Promise<PreparedServiceRequestType> {
	let requestId: string | undefined;
	let traceId: string | undefined;
	let spanId: string | undefined;
	let requestContext: Owned | undefined;
	try {
		const timeout = operation.execution.timeout;
		const correlation = await requestWire.correlation(
			request,
			options.requestId === undefined ? {} : { requestId: options.requestId },
		);
		requestId = correlation.requestId;
		traceId = options.traceId?.(request) ?? correlation.traceId;
		spanId = correlation.spanId;
		const clock = serviceContext.clock;
		requestContext = context.child(serviceContext, {
			id: requestId,
			...(traceId !== undefined ? { traceId } : {}),
			signal: request.signal,
			...(timeout === undefined ? {} : { deadline: clock.now().add(timeout) }),
		});
		const values = createContextStore();
		const requirementRuntime = options.adapters?.requirements ?? DefaultRequirementRuntime;
		const requestEffects = effect.scope(requestContext, {
			effects: operation.effects,
			...(options.adapters?.effect === undefined ? {} : { emitter: options.adapters.effect }),
		});
		const requestRequirements = requirements.scope(requestEffects, {
			interpreters: requirementRuntime.interpreters,
			unknown: requirementRuntime.unknown,
		});
		return Object.freeze({ requestId, traceId, spanId, requestContext, requestRequirements, values });
	} catch (error) {
		if (requestContext !== undefined) {
			try {
				await requestContext[Symbol.asyncDispose]();
			} catch { /* preserve the setup failure */ }
		}
		try {
			await requestWire.disposeMemo(request);
		} catch { /* cleanup remains best effort */ }
		throw new ServiceRequestSetupError(normalizeError(error), { requestId, traceId, spanId });
	}
}

/** Await selected observers in declaration order and contain their failures; observers must bound their own latency. @internal */
export async function emitObservers(
	definitions: readonly ServiceObserverDefinition[],
	handlers: ReadonlyMap<ServiceObserverDefinition, ServiceObserverHandler>,
	value: ServiceObserverEvent,
): Promise<void> {
	for (const definition of definitions) {
		if (!definition.events.includes(value.kind)) continue;
		const handler = handlers.get(definition);
		if (!handler) continue;
		try {
			await handler.handle(value);
		} catch {
			// Diagnostics are observational. A broken observer must not change the
			// service response, cancellation, or cleanup contract.
		}
	}
}

/** Project route/correlation metadata without headers or bodies. Error names/messages remain sensitive caller diagnostics. @internal */
export function serviceEvent(
	kind: ServiceObserverEventKind,
	operation: EffectiveServiceOperation,
	request: Request,
	correlation:
		| Readonly<{ readonly requestId?: string; readonly traceId?: string; readonly spanId?: string }>
		| undefined,
	details: Readonly<{
		readonly status?: number;
		readonly responseBytes?: number;
		readonly completion?: Readonly<{ readonly outcome: 'completed' | 'cancelled' | 'errored'; readonly bytes: number }>;
		readonly error?: unknown;
	}> = Object.freeze({}),
): ServiceObserverEvent {
	const normalized = details.error === undefined ? undefined : normalizeError(details.error);
	return Object.freeze({
		kind,
		serviceId: operation.service.id,
		...(correlation?.requestId === undefined ? {} : { requestId: correlation.requestId }),
		...(correlation?.traceId === undefined ? {} : { traceId: correlation.traceId }),
		...(correlation?.spanId === undefined ? {} : { spanId: correlation.spanId }),
		method: request.method.toUpperCase(),
		path: operation.path,
		endpointId: operation.endpoint.id,
		operationId: operation.operation.operationId,
		...(details.status === undefined ? {} : { status: details.status }),
		...(details.responseBytes === undefined ? {} : { responseBytes: details.responseBytes }),
		...(details.completion === undefined ? {} : { completion: details.completion }),
		...(normalized === undefined
			? {}
			: { error: Object.freeze({ name: normalized.name, message: normalized.message }) }),
	});
}

/**
 * Keep request-local middleware values under exact definition-object keys.
 *
 * Each request gets a fresh map. Equal IDs on independently authored definitions
 * do not share a value; a read before its producer runs fails explicitly.
 *
 * @internal
 */
function createContextStore(): ServiceContextStore {
	const values = new Map<MiddlewareContextDefinition, unknown>();
	return Object.freeze({
		/**
		 * Test whether this exact middleware context definition has a value in this request.
		 *
		 * @internal
		 */
		has<Definition extends MiddlewareContextDefinition>(definition: Definition): boolean {
			return values.has(definition);
		},
		/**
		 * Read a value only after its producer ran; an equal ID on another definition cannot supply it.
		 *
		 * @internal
		 */
		get<Definition extends MiddlewareContextDefinition>(definition: Definition): MiddlewareContextValue<Definition> {
			if (!values.has(definition)) {
				throw new TypeError(`Middleware context ${JSON.stringify(definition.id)} is unavailable.`);
			}
			return values.get(definition) as MiddlewareContextValue<Definition>;
		},
		/**
		 * Publish the value under its exact middleware context definition for later stages of this request.
		 *
		 * @internal
		 */
		set<Definition extends MiddlewareContextDefinition>(
			definition: Definition,
			value: MiddlewareContextValue<Definition>,
		): void {
			values.set(definition, value);
		},
	});
}

/** Normalize JavaScript's unrestricted thrown values before exposing them to host callbacks. */
export function normalizeError(reason: unknown): Error {
	return reason instanceof Error ? reason : new Error(fault.message(reason), { cause: reason });
}
