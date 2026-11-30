/** The request stages before the handler: middleware, adapters, patches and resilience. @module */
import * as context from '@okikio/context';
import type { MiddlewareDefinition, MiddlewareHandler } from '@okikio/server/middleware';
import * as problem from '@okikio/http/problem';
import type { ResourceCollection } from '@okikio/capability/resource';
import type {
	CreateServiceOptions,
	EffectiveServiceOperation,
	ServiceContextStore,
	ServiceExecutionContext,
	ServiceInputValues,
	ServiceRequestState,
	ServiceRequestStatePatch,
	ServiceRequestValues,
	ServiceStageResult,
} from './types.ts';
import { createResourceResolver, type ResourceEnvelopesType, ServiceRuntimeConfigurationError } from './resources.ts';

/** An absent adapter contributes no request values or failure; its immutable result has no request authority. */
const EmptyAdapterResult = Promise.resolve(Object.freeze({}));

/**
 * Apply the compiled policies for admission or an operation attempt.
 * Empty stages forward the downstream promise. Active policies receive a frozen
 * request-state view and may retry or replace the result through the configured
 * adapter. Synchronous adapter failures remain rejections of this stage.
 *
 * @internal
 */
export function runResilienceStage<Host extends object, Values extends ServiceRequestValues>(
	operation: EffectiveServiceOperation,
	stage: 'admission' | 'operation',
	state: MutableServiceRequestState<Host, Values>,
	options: CreateServiceOptions<Host, Values>,
	next: () => Promise<ServiceStageResult>,
): Promise<ServiceStageResult> {
	try {
		const policies = stage === 'admission' ? operation.execution.admission : operation.execution.operation;
		// An absent stage cannot inspect or replace its downstream result.
		return policies.length === 0
			? next()
			: Promise.resolve(options.adapters!.resilience!.run(policies, freezeState(state), next));
	} catch (error) {
		return Promise.reject(error);
	}
}

/**
 * Run one compiled middleware stage with a request-local continuation guard.
 * Empty stages forward the final promise. Each declared middleware resolves by
 * exact definition identity and borrows only its prepared resource envelope.
 * Calling a continuation twice rejects before downstream work repeats.
 *
 * @internal
 */
export function runMiddleware<Host extends object, Values extends ServiceRequestValues>(
	definitions: readonly MiddlewareDefinition[],
	state: MutableServiceRequestState<Host, Values>,
	handlers: ReadonlyMap<MiddlewareDefinition, MiddlewareHandler>,
	final: () => Promise<ServiceStageResult>,
): Promise<ServiceStageResult> {
	if (definitions.length === 0) {
		try {
			context.check(state.ctx);
			return final();
		} catch (error) {
			return Promise.reject(error);
		}
	}
	let index = -1;
	/** Advance one monotonic continuation index before entering user code to reject reentrant duplicate next calls. */
	const dispatch = async (position: number): Promise<ServiceStageResult> => {
		context.check(state.ctx);
		if (position <= index) throw new TypeError('Middleware called next() more than once.');
		index = position;
		const definition = definitions[position];
		if (!definition) return await final();
		const handler = handlers.get(definition);
		if (!handler) throw new ServiceRuntimeConfigurationError(`Middleware ${definition.id} has no runtime handler.`);
		return await handler.handle({
			request: state.request,
			host: state.host,
			values: state.values,
			resources: createResourceResolver(
				state.resources,
				state.resourceEnvelopes.middleware.get(definition)!,
				state.ctx,
			),
			ctx: state.ctx,
		}, async () => await dispatch(position + 1)) as ServiceStageResult;
	};
	return dispatch(0);
}

/**
 * Apply declared runtime capabilities to a frozen request-state view.
 * An empty declaration shares a frozen empty result that contains no request
 * authority. Active adapters may return a value patch or a problem; their
 * synchronous failures become rejections without changing failure identity.
 *
 * @internal
 */
export function runAdapter<Host extends object, Values extends ServiceRequestValues, Definition>(
	runtime:
		| ((
			definitions: readonly Definition[],
			state: ServiceRequestState<Host, Values>,
		) => Promise<ServiceRequestStatePatch<Values> | problem.ProblemResult | void>)
		| undefined,
	definitions: readonly Definition[],
	state: MutableServiceRequestState<Host, Values>,
	required = true,
): Promise<Readonly<{ readonly patch?: ServiceRequestStatePatch<Values>; readonly result?: problem.ProblemResult }>> {
	if (definitions.length === 0) return EmptyAdapterResult;
	if (!runtime) {
		if (required) {
			return Promise.reject(
				new ServiceRuntimeConfigurationError('A required service runtime adapter was not supplied.'),
			);
		}
		return EmptyAdapterResult;
	}
	try {
		return Promise.resolve(runtime(definitions, freezeState(state))).then((result) => {
			if (problem.is(result)) return Object.freeze({ result });
			return result === undefined ? EmptyAdapterResult : Object.freeze({ patch: result });
		});
	} catch (error) {
		return Promise.reject(error);
	}
}

/**
 * Expose a shallow request-state view and an operation-limited resource resolver.
 * Borrowed Request, host, values, and context keep their owners; Object.freeze does not freeze those resources.
 *
 * @internal
 */
export function freezeState<Host extends object, Values extends ServiceRequestValues>(
	state: MutableServiceRequestState<Host, Values>,
): ServiceRequestState<Host, Values> {
	const { requestValues, resources, resourceEnvelopes, ...base } = state;
	return Object.freeze({
		...requestValues,
		...base,
		resources: createResourceResolver(resources, resourceEnvelopes.operations.get(state.operation)!, state.ctx),
	});
}

/**
 * Merge adapter-contributed request values while preserving the runtime-owned context, Request, and resource envelopes.
 *
 * @internal
 */
export function applyPatch<Host extends object, Values extends ServiceRequestValues>(
	state: MutableServiceRequestState<Host, Values>,
	patch: ServiceRequestStatePatch<Values> | undefined,
): MutableServiceRequestState<Host, Values> {
	if (patch === undefined) return state;
	return {
		...state,
		requestValues: {
			...state.requestValues,
			...patch,
		},
	};
}

/** Internal mutable request state used while ordered adapters add validated request values. */
export interface MutableServiceRequestState<
	Host extends object,
	Values extends ServiceRequestValues,
> {
	request: Request;
	readonly host: Host;
	ctx: ServiceExecutionContext;
	readonly resources: ResourceCollection;
	readonly resourceEnvelopes: ResourceEnvelopesType;
	readonly values: ServiceContextStore;
	readonly operation: EffectiveServiceOperation;
	input: ServiceInputValues;
	requestValues: ServiceRequestStatePatch<Values>;
}
