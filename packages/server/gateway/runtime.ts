import type { CatalogEntryIdentity } from '@okikio/collection/catalog';
import { joinPath } from '../endpoint/path.ts';
import * as response from '@okikio/http/response';
import * as problem from '@okikio/http/problem';
import * as requestWire from '@okikio/http/request';
import { GatewayProblems } from './problems.ts';
import * as fault from '@okikio/result/fault';
import * as http from '../http/mod.ts';
import type {
	CompiledGateway,
	CompiledGatewayRoute,
	CreateGatewayOptions,
	GatewayObserverDefinition,
	GatewayObserverEvent,
	GatewayObserverEventKind,
	GatewayObserverHandler,
	GatewayRequestPatch,
	GatewayRequestState,
	GatewayRuntime,
	PreparedGatewayRequest,
	PrepareGatewayRequestOptions,
} from './types.ts';
import {
	abortableResponse,
	applyForwardingHeaders,
	applyHeaders,
	applyMetadataHeaders,
	applyRedirectPolicy,
	boundedBody,
	contentLength,
	correlated,
	forwardedResponse,
	invalidBody,
	normalizeError,
	sanitizedForwardHeaders,
	sanitizedHeaders,
	timerMilliseconds,
	tooLarge,
} from './forwarding.ts';

const routeIndexCache = new WeakMap<CompiledGateway, ReadonlyMap<string, CompiledGatewayRoute>>();

/** Match one request against the compiler-prepared public route table. */
export function match(
	compiled: CompiledGateway,
	request: Pick<Request, 'method' | 'url'>,
): CompiledGatewayRoute | undefined {
	const pathname = new URL(request.url).pathname;
	const key = http.matchRoute(compiled.routePlan, request.method, pathname);
	return key === undefined ? undefined : routeIndex(compiled).get(key);
}

/**
 * Prepare one request for a trusted downstream hop using the gateway's generic transport rules.
 *
 * This is the same trust normalization used by compiled service forwarding: caller-owned
 * forwarding and reserved trust headers are removed, correlation is reconstructed, and
 * forwarding metadata is derived only from the host-trusted client address. It intentionally
 * does not choose a route or apply service credential policy, so application composition can
 * use it for provider proxy paths and unmatched frontend continuation without duplicating the
 * security-sensitive header mechanics.
 */
export async function prepare(
	request: Request,
	options: PrepareGatewayRequestOptions = {},
): Promise<PreparedGatewayRequest> {
	const correlation = await requestWire.correlation(
		request,
		options.requestId === undefined ? {} : { requestId: options.requestId },
	);
	const headers = sanitizedForwardHeaders(request.headers, options);
	for (const [name, value] of requestWire.propagationHeaders(correlation)) headers.set(name, value);
	applyForwardingHeaders(headers, request, options.clientIp?.(request));
	if (options.metadataHeaders?.requestId !== undefined) {
		headers.set(options.metadataHeaders.requestId, correlation.requestId);
	}
	return Object.freeze({
		request: new Request(request, { headers }),
		requestId: correlation.requestId,
		correlation,
	});
}

/** Create a fetch-compatible runtime from one compiled gateway. */
export function create(compiled: CompiledGateway, options: CreateGatewayOptions = {}): GatewayRuntime {
	validateRuntimeAdapters(compiled, options);
	const fetcher = options.fetch ?? globalThis.fetch;
	const observers = observerIndex(options.observers ?? []);
	return Object.freeze({
		fetch: async (request: Request) => {
			const correlation = await requestWire.correlation(
				request,
				options.requestId === undefined ? {} : { requestId: options.requestId },
			);
			const route = match(compiled, request);
			if (!route) {
				if (observed(compiled.definition.observers, 'denied')) {
					await emit(
						compiled.definition.observers,
						observers,
						event('denied', compiled.definition.id, correlation, request),
					);
				}
				return correlated(
					problemResponse(problem.create(GatewayProblems.NotFound, { instance: new URL(request.url).pathname })),
					correlation.requestId,
					options,
				);
			}
			return await forward(compiled, route, request, correlation, fetcher, options, observers);
		},
	});
}

/**
 * Forward one matched route under the caller signal and an optional gateway deadline. The response
 * body retains that deadline until completion; receiving headers alone does not finish the request.
 */
async function forward(
	compiled: CompiledGateway,
	route: CompiledGatewayRoute,
	request: Request,
	correlation: requestWire.RequestCorrelation,
	fetcher: typeof fetch,
	options: CreateGatewayOptions,
	observers: ReadonlyMap<GatewayObserverDefinition, GatewayObserverHandler>,
): Promise<Response> {
	// A controller is needed only for the gateway-owned deadline. The incoming
	// signal already owns caller cancellation when no deadline is configured.
	let signal = request.signal;
	let timer: ReturnType<typeof setTimeout> | undefined;
	if (route.timeout !== undefined) {
		const controller = new AbortController();
		signal = AbortSignal.any([request.signal, controller.signal]);
		timer = setTimeout(
			() => controller.abort(new DOMException('Gateway deadline exceeded.', 'TimeoutError')),
			timerMilliseconds(route.timeout),
		);
	}
	const requestId = correlation.requestId;
	const state = Object.freeze({ request, route, requestId, correlation, signal } satisfies GatewayRequestState);
	const base = (kind: GatewayObserverEventKind): GatewayObserverEvent =>
		event(kind, compiled.definition.id, correlation, request, route);
	const finish = (httpResponse: Response, forwarded = false): Response => {
		// Generated problems get correlation only. Upstream responses additionally
		// apply credentials and cache policy in the same sanitized header copy.
		const prepared = forwarded
			? forwardedResponse(httpResponse, route, requestId, options)
			: correlated(httpResponse, requestId, options);
		const abortable = abortableResponse(prepared, signal);
		// Completion tracking owns the deadline and declared terminal events only.
		// Caller cancellation still owns the abortable body when neither needs tracking.
		if (
			timer === undefined && !observed(route.observers, 'completed') &&
			!observed(route.observers, 'failed') && !observed(route.observers, 'aborted')
		) return abortable;
		return response.onComplete(abortable, async (completion) => {
			if (timer !== undefined) clearTimeout(timer);
			let kind: GatewayObserverEventKind = 'failed';
			if (completion.outcome === 'completed') kind = 'completed';
			else if (signal.aborted) kind = 'aborted';
			if (observed(route.observers, kind)) {
				await emit(
					route.observers,
					observers,
					Object.freeze({
						...base(kind),
						status: httpResponse.status,
						responseBytes: completion.bytes,
						completion: Object.freeze({ outcome: completion.outcome, bytes: completion.bytes }),
					}),
				);
			}
		});
	};
	const finishProblem = (value: problem.ProblemResult): Response => finish(problemResponse(value));
	try {
		signal.throwIfAborted();
		const headers = sanitizedHeaders(request.headers, route, options);
		for (const [name, value] of requestWire.propagationHeaders(correlation)) headers.set(name, value);
		applyForwardingHeaders(headers, request, options.clientIp?.(request));
		const authentication = await runAdapter(options.adapters?.authenticate, route.authenticate, state);
		if (problem.is(authentication)) return finishProblem(authentication);
		applyHeaders(headers, authentication?.headers);
		const assertion = await runAdapter(options.adapters?.assert, route.assertions, state);
		if (problem.is(assertion)) return finishProblem(assertion);
		applyHeaders(headers, assertion?.headers);
		applyMetadataHeaders(headers, route, requestId, options.metadataHeaders);

		const body = await boundedBody(request, route.bodyLimit, signal);
		if (body === tooLarge) {
			return finishProblem(problem.create(GatewayProblems.BodyTooLarge, {
				detail: `The request body exceeds ${route.bodyLimit} bytes.`,
				instance: new URL(request.url).pathname,
			}));
		}
		if (body === invalidBody) {
			return finishProblem(problem.create(GatewayProblems.InvalidRequest, {
				detail: 'The Content-Length header is invalid.',
				instance: new URL(request.url).pathname,
			}));
		}

		const source = new URL(request.url);
		const target = new URL(route.origin);
		target.pathname = joinPath(target.pathname, source.pathname);
		target.search = source.search;
		const upstreamBody = body instanceof Uint8Array ? new Blob([new Uint8Array(body)]) : body;
		const upstreamInit: RequestInit & { duplex?: 'half' } = {
			method: request.method,
			headers,
			...(upstreamBody !== undefined ? { body: upstreamBody, duplex: 'half' as const } : {}),
			redirect: 'manual',
			signal,
		};
		const upstream = new Request(target, upstreamInit);
		if (observed(route.observers, 'forwarding')) {
			await emit(
				route.observers,
				observers,
				Object.freeze({
					...base('forwarding'),
					...(body instanceof Uint8Array ? { requestBytes: body.byteLength } : contentLength(request)),
				}),
			);
		}
		const upstreamResponse = await fetcher(upstream);
		// A custom Fetch adapter can resolve after cancellation. Start retiring
		// its late body, but do not let a stalled cancel hook delay refusal or
		// replace the authoritative abort reason. discard observes cleanup errors.
		if (signal.aborted) {
			void response.discard(upstreamResponse, signal.reason);
			signal.throwIfAborted();
		}
		if (observed(route.observers, 'response')) {
			await emit(route.observers, observers, Object.freeze({ ...base('response'), status: upstreamResponse.status }));
		}
		const redirected = applyRedirectPolicy(upstreamResponse, route, source);
		if (problem.is(redirected)) {
			await response.discard(upstreamResponse, redirected);
			return finishProblem(redirected);
		}
		return finish(redirected, true);
	} catch (error) {
		if (request.signal.aborted) {
			if (timer !== undefined) clearTimeout(timer);
			if (observed(route.observers, 'aborted')) {
				await emit(
					route.observers,
					observers,
					Object.freeze({
						...base('aborted'),
						error: safeError(error),
					}),
				);
			}
			throw request.signal.reason;
		}
		await safeOnError(options, error, state);
		const aborted = signal.aborted;
		const kind = aborted ? 'aborted' : 'failed';
		if (observed(route.observers, kind)) {
			await emit(
				route.observers,
				observers,
				Object.freeze({ ...base(kind), error: safeError(error) }),
			);
		}
		if (aborted) {
			return finishProblem(problem.create(GatewayProblems.DeadlineExceeded, {
				instance: new URL(request.url).pathname,
				cause: error,
			}));
		}
		return finishProblem(problem.create(GatewayProblems.Unavailable, {
			instance: new URL(request.url).pathname,
			cause: error,
		}));
	}
}

/**
 * Invoke the host adapter only when this route declares requirements. The adapter owns the
 * authorization decision and must cooperate with state.signal; this call does not forcibly interrupt
 * host work.
 */
async function runAdapter(
	runtime:
		| ((
			requirements: readonly CatalogEntryIdentity[],
			state: GatewayRequestState,
		) =>
			| GatewayRequestPatch
			| problem.ProblemResult
			| void
			| Promise<GatewayRequestPatch | problem.ProblemResult | void>)
		| undefined,
	requirements: readonly CatalogEntryIdentity[],
	state: GatewayRequestState,
): Promise<GatewayRequestPatch | problem.ProblemResult | void> {
	if (requirements.length === 0) return undefined;
	if (!runtime) throw new TypeError('A required gateway runtime adapter was not supplied.');
	return await runtime(requirements, state);
}

/**
 * Checks required gateway runtime adapters before traffic starts.
 *
 * @internal
 */
function validateRuntimeAdapters(compiled: CompiledGateway, options: CreateGatewayOptions): void {
	if (compiled.routes.some((route) => route.authenticate.length > 0) && !options.adapters?.authenticate) {
		throw new TypeError('Compiled gateway requires an authentication runtime.');
	}
	if (compiled.routes.some((route) => route.assertions.length > 0) && !options.adapters?.assert) {
		throw new TypeError('Compiled gateway requires an assertion runtime.');
	}
	const handlers = new Map((options.observers ?? []).map((handler) => [handler.definition, handler] as const));
	for (const definition of compiled.definition.observers) {
		if (!handlers.has(definition)) {
			throw new TypeError(`Gateway observer ${JSON.stringify(definition.id)} has no runtime handler.`);
		}
	}
	for (const handler of options.observers ?? []) {
		if (!compiled.definition.observers.includes(handler.definition)) {
			throw new TypeError(
				`Gateway observer handler ${JSON.stringify(handler.definition.id)} is outside the compiled gateway.`,
			);
		}
	}
}

/**
 * Index host handlers by exact observer definition identity. Runtime validation rejects missing or
 * unrelated declarations before requests arrive.
 */
function observerIndex(
	handlers: readonly GatewayObserverHandler[],
): ReadonlyMap<GatewayObserverDefinition, GatewayObserverHandler> {
	return new Map(handlers.map((handler) => [handler.definition, handler] as const));
}

/** Avoid allocating diagnostic records when no declared observer accepts the event. */
function observed(definitions: readonly GatewayObserverDefinition[], kind: GatewayObserverEventKind): boolean {
	return definitions.some((definition) => definition.events.includes(kind));
}

/**
 * Await selected observers in declaration order and suppress their failures. A slow handler can still
 * delay forwarding or completion; observational means it cannot replace the routing result, not that
 * it runs in the background.
 */
async function emit(
	definitions: readonly GatewayObserverDefinition[],
	handlers: ReadonlyMap<GatewayObserverDefinition, GatewayObserverHandler>,
	value: GatewayObserverEvent,
): Promise<void> {
	for (const definition of definitions) {
		if (!definition.events.includes(value.kind)) continue;
		try {
			await handlers.get(definition)?.handle(value);
		} catch { /* observational handlers cannot alter routing */ }
	}
}

/**
 * Project routing identities and the URL pathname into immutable telemetry. Omit query strings, bodies
 * and credentials rather than copying the request into diagnostics.
 */
function event(
	kind: GatewayObserverEventKind,
	gatewayId: string,
	correlation: requestWire.RequestCorrelation,
	request: Request,
	route?: CompiledGatewayRoute,
): GatewayObserverEvent {
	const url = new URL(request.url);
	return Object.freeze({
		kind,
		gatewayId,
		requestId: correlation.requestId,
		traceId: correlation.traceId,
		spanId: correlation.spanId,
		method: request.method,
		pathname: url.pathname,
		...(route === undefined ? {} : {
			routeId: route.id,
			serviceId: route.serviceId,
			endpointId: route.endpointId,
			operationId: route.operationId,
		}),
	});
}

/** Bind compiler route identities to concrete gateway routes once per compiled gateway. */
function routeIndex(compiled: CompiledGateway): ReadonlyMap<string, CompiledGatewayRoute> {
	const existing = routeIndexCache.get(compiled);
	if (existing) return existing;
	const value = new Map<string, CompiledGatewayRoute>();
	for (const route of compiled.routes) {
		value.set(http.routeKey({ kind: 'route', method: route.method, path: route.path }), route);
	}
	routeIndexCache.set(compiled, value);
	return value;
}

/**
 * Serialize an already-selected gateway ProblemResult into the problem+json transport representation.
 * This does not classify arbitrary exceptions.
 */
function problemResponse(result: problem.ProblemResult): Response {
	const [body, status, headers] = result;
	const normalized = response.toHeaders(
		response.mergeHeaders(headers, { 'Content-Type': 'application/problem+json; charset=utf-8' }),
	);
	return new Response(JSON.stringify(body), { status, headers: normalized });
}

/**
 * Await the optional host error observer without allowing its rejection to replace the transport
 * failure. A handler that never settles can still delay the response.
 */
async function safeOnError(options: CreateGatewayOptions, error: unknown, state: GatewayRequestState): Promise<void> {
	try {
		await options.onError?.(normalizeError(error), state);
	} catch { /* observers cannot replace original failure */ }
}

/**
 * Bound diagnostic depth and text, then mask common authorization and query-token patterns. This is a
 * limited diagnostic projection, not a general secret-redaction guarantee.
 */
function safeError(value: unknown): Readonly<{ readonly name: string; readonly message: string }> {
	const diagnostic = fault.encode(value, {
		maximumDepth: 2,
		maximumEntries: 8,
		maximumStringLength: 1_024,
		includeStack: false,
	});
	const reportedName = fault.isRecord(diagnostic) ? diagnostic.name : undefined;
	const name = typeof reportedName === 'string' ? reportedName : 'UnknownError';
	const raw = fault.message(value, { maximumDepth: 2, maximumEntries: 8, maximumStringLength: 1_024 });
	const message = raw
		.replace(/(bearer|basic)\s+[^\s,;]+/gi, '$1 [REDACTED]')
		.replace(/([?&](?:token|api[_-]?key|secret)=)[^&#\s]+/gi, '$1[REDACTED]')
		.slice(0, 1_024);
	return Object.freeze({ name, message });
}
