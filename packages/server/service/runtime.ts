/** Build the service runtime: it parses inputs, runs one operation through its stages and turns the result into a response. The stages live in `resources.ts`, `requests.ts`, `body.ts` and `stages.ts`. @module */
import { SchemaValidationError } from '@okikio/schema';
import * as json from '@okikio/collection/record/json';

import * as endpoint from '@okikio/server/endpoint';

import * as http from '../http/mod.ts';
import * as context from '@okikio/context';
import type { Context } from '@okikio/context';
import type { MiddlewareDefinition, MiddlewareHandler } from '@okikio/server/middleware';

import * as problem from '@okikio/http/problem';
import * as response from '@okikio/http/response';
import type { ResourceCollection } from '@okikio/capability/resource';
import * as resource from '@okikio/capability/resource';
import * as requestWire from '@okikio/http/request';
import * as requirements from '@okikio/capability/requirement';

import { ServerProblems } from '../problems.ts';
import type {
	CompiledService,
	CreateServiceOptions,
	EffectiveServiceOperation,
	ServiceInputValues,
	ServiceObserverDefinition,
	ServiceObserverEventKind,
	ServiceObserverHandler,
	ServiceRequestValues,
	ServiceRuntime,
	ServiceStageResult,
} from './types.ts';

/** Framework-owned problems that a service runtime may produce independently of endpoint declarations. */
import * as telemetry from '@okikio/telemetry/instrument';
import {
	createResourceResolver,
	observerIndex,
	prepareResourceEnvelopes,
	type ResourceEnvelopesType,
	validateRuntimeAdapters,
} from './resources.ts';
import {
	compareServiceRoutes,
	emitObservers,
	normalizeError,
	type PreparedServiceRequestType,
	prepareRequest,
	raceWithSignal,
	serviceEvent,
	ServiceRequestSetupError,
} from './requests.ts';
import {
	bodyTooLarge,
	boundedRequest,
	emptyValuePatch,
	hasHeader,
	invalidBody,
	isAsyncIterable,
	paginationParameters,
	rawInput,
	responseContentType,
	streamFromAsync,
} from './body.ts';
import {
	applyPatch,
	freezeState,
	type MutableServiceRequestState,
	runAdapter,
	runMiddleware,
	runResilienceStage,
} from './stages.ts';
export { ServiceRuntimeConfigurationError } from './resources.ts';
const FrameworkProblemDefinitions = Object.freeze(
	Object.values(ServerProblems) satisfies readonly problem.ProblemDefinition[],
);

/**
 * Create a Fetch application from a checked service plan, without opening a port.
 *
 * Pass application-owned clients through `options.host`; the runtime borrows them.
 * Its Context owns cancellation and the lazy collection owns resources constructed
 * by declared factories. Consume or cancel response bodies, then await disposal
 * to join owned cleanup. An empty host is sufficient when no factory needs clients.
 * An unread incoming body remains borrowed: request teardown starts cancellation
 * without waiting for its source's asynchronous cleanup.
 */
export function create<Host extends object, Values extends ServiceRequestValues = ServiceRequestValues>(
	compiled: CompiledService<import('./types.ts').ServiceDefinition, Host>,
	options: CreateServiceOptions<Host, Values>,
): ServiceRuntime {
	validateRuntimeAdapters(compiled, options.adapters);
	const observers = observerIndex(compiled.definition.observers, options.observers ?? []);
	const resourceEnvelopes = prepareResourceEnvelopes(compiled.operations);
	const serviceContext = context.create({
		id: `service:${compiled.definition.id}`,
		...(options.instrument === undefined ? {} : { instrument: options.instrument }),
	});
	let resources: ResourceCollection;
	try {
		resources = resource.create(compiled.implementation.resources, {
			...(options.environment !== undefined ? { environment: options.environment } : {}),
			...(options.source !== undefined ? { source: options.source } : {}),
			host: options.host,
			ctx: serviceContext,
			...(options.adapters?.requirements === undefined ? {} : { requirements: options.adapters.requirements }),
		});
	} catch (error) {
		void serviceContext[Symbol.asyncDispose]();
		throw error;
	}
	const middlewareByDefinition = new Map(
		compiled.implementation.middleware.map((handler) => [handler.definition, handler] as const),
	);
	let disposed = false;
	const routes = Object.freeze(
		compiled.operations.map((operation) =>
			Object.freeze({
				method: operation.method.toUpperCase(),
				path: operation.path,
				handler(request: Request) {
					if (disposed) return new Response('Service runtime is disposed.', { status: 503 });
					return observeOperation(
						operation,
						request,
						resources,
						serviceContext,
						middlewareByDefinition,
						resourceEnvelopes,
						observers,
						options,
					);
				},
			})
		).sort(compareServiceRoutes),
	);
	const app = http.create({
		routes: routes.map((route) => http.route(route.method, route.path, route.handler)),
		notFound: (request) =>
			http.problemResponse(problem.create(ServerProblems.NotFound, {
				instance: new URL(request.url).pathname,
			})),
	});

	return Object.freeze({
		routes,
		resources,
		fetch(request: Request) {
			if (disposed) return new Response('Service runtime is disposed.', { status: 503 });
			return app.fetch(request);
		},
		/**
		 * Releases owned state and waits for cleanup completion when used with `await using`.
		 *
		 * @internal
		 */
		async [Symbol.asyncDispose]() {
			if (disposed) return;
			disposed = true;
			try {
				await resources[Symbol.asyncDispose]();
			} finally {
				await serviceContext[Symbol.asyncDispose]();
			}
		},
	});
}

/**
 * Execute one compiled service operation as a finite request.
 *
 * ```text
 * Request
 *   -> correlation + Context
 *   -> request middleware
 *   -> authentication
 *   -> parse and validate input
 *   -> after-validation middleware + admission policies
 *   -> requirements + operation policies
 *   -> endpoint handler
 *   -> validate declared result
 *   -> response middleware
 *   -> Response headers available
 *   -> body EOF / cancellation / error
 *   -> request-context disposal + completion observation
 *
 * any declared failure -> mapped HTTP problem
 * any unexpected fault -> runtime fault handling
 * ```
 *
 * The function uses only definitions and implementations selected by the
 * compiled service. Request-local state stays inside the request context.
 *
 * @internal
 */
async function serveOperation<Host extends object, Values extends ServiceRequestValues>(
	operation: EffectiveServiceOperation,
	request: Request,
	resources: ResourceCollection,
	serviceContext: Context,
	middlewareByDefinition: ReadonlyMap<MiddlewareDefinition, MiddlewareHandler>,
	resourceEnvelopes: ResourceEnvelopesType,
	observers: ReadonlyMap<ServiceObserverDefinition, ServiceObserverHandler>,
	options: CreateServiceOptions<Host, Values>,
): Promise<Response> {
	// An empty observer declaration needs no event snapshot or async emission.
	// Response completion still owns request cleanup whether observation exists or not.
	const observed = operation.service.observers.length > 0;
	let prepared: PreparedServiceRequestType;
	try {
		prepared = await prepareRequest(operation, request, serviceContext, options);
	} catch (error) {
		const setupError = error instanceof ServiceRequestSetupError
			? error
			: new ServiceRequestSetupError(normalizeError(error));
		const cause = setupError.cause instanceof Error ? setupError.cause : setupError;
		if (observed) {
			await emitObservers(
				operation.service.observers,
				observers,
				serviceEvent(
					'failed',
					operation,
					request,
					setupError.correlation,
					{ error: cause },
				),
			);
		}
		const result = http.problemResponse(problem.create(ServerProblems.Internal, {
			instance: new URL(request.url).pathname,
			cause,
		}));
		return setupError.requestId === undefined
			? result
			: http.withHeaders(result, { 'X-Request-ID': setupError.requestId });
	}
	const { requestId, requestContext, requestRequirements, values } = prepared;
	if (observed) {
		await emitObservers(operation.service.observers, observers, serviceEvent('started', operation, request, prepared));
	}
	let activeRequest = request;
	let mutableState: MutableServiceRequestState<Host, Values> = {
		request: activeRequest,
		host: options.host,
		ctx: requestRequirements,
		input: Object.freeze({}),
		resources,
		resourceEnvelopes,
		values,
		operation,
		requestValues: emptyValuePatch<Values>(),
	};
	let disposed = false;
	/** Release request authority once; response completion, rather than header creation, owns normal disposal. */
	const disposeRequest = async (): Promise<void> => {
		if (disposed) return;
		disposed = true;
		await requestContext[Symbol.asyncDispose]();
		try {
			await requestWire.disposeMemo(activeRequest);
		} catch { /* cleanup remains best effort */ }
		if (activeRequest !== request) {
			try {
				await requestWire.disposeMemo(request);
			} catch { /* cleanup remains best effort */ }
		}
	};
	/** Attach correlation now and defer request teardown until the response body reaches a terminal outcome. */
	const finish = async (httpResponse: Response): Promise<Response> => {
		const completedResponse = http.withHeaders(httpResponse, { 'X-Request-ID': requestId });
		if (observed) {
			await emitObservers(
				operation.service.observers,
				observers,
				serviceEvent(
					'response',
					operation,
					activeRequest,
					prepared,
					{ status: completedResponse.status },
				),
			);
		}
		return response.onComplete(completedResponse, async (completion) => {
			await disposeRequest();
			const kind: ServiceObserverEventKind = completion.outcome === 'completed'
				? 'completed'
				: completion.outcome === 'cancelled'
				? 'aborted'
				: 'failed';
			if (observed) {
				await emitObservers(
					operation.service.observers,
					observers,
					serviceEvent(
						kind,
						operation,
						activeRequest,
						prepared,
						{
							status: completedResponse.status,
							responseBytes: completion.bytes,
							completion: Object.freeze({ outcome: completion.outcome, bytes: completion.bytes }),
							...(completion.reason === undefined ? {} : { error: completion.reason }),
						},
					),
				);
			}
		});
	};

	try {
		// Readers and middleware share the earliest owned deadline, including stalled bodies.
		// Supplying the borrowed stream explicitly retains its cancellation owner on every host.
		const originalBody = request.body;
		const scopedInit: RequestInit & { readonly duplex: 'half' } = {
			// Fetch forbids an explicit stream body in no-cors mode, even for an existing byte body.
			...(request.mode === 'no-cors' ? {} : { body: originalBody }),
			signal: requestContext.signal,
			duplex: 'half',
		};
		const scopedRequest = new Request(request, scopedInit);
		activeRequest = scopedRequest;
		// Keep the scoped Request reachable from its owner while a body read waits.
		// Node's Request signal follows its source through weak references; the
		// pending read alone need not retain that follower until the deadline fires.
		const cancelRequestInputs = (): void => {
			const scopedBody = scopedRequest.body;
			const reason = requestContext.signal.reason;
			// A locked reader owns cancellation through the forwarded signal. An
			// unread body still needs cancellation when the request lifetime ends.
			// Its source is borrowed: a slow or rejected cancel callback must not
			// delay the response or runtime disposal, so contain rejection here.
			if (scopedBody !== null && !scopedBody.locked) {
				void scopedBody.cancel(reason).catch(() => {});
			}
			// Some hosts retain a distinct unused branch when adopting a body.
			if (originalBody !== null && originalBody !== scopedBody && !originalBody.locked) {
				void originalBody.cancel(reason).catch(() => {});
			}
		};
		if (requestContext.signal.aborted) cancelRequestInputs();
		else {
			requestContext.signal.addEventListener('abort', cancelRequestInputs, { once: true });
			requestContext.defer(() => requestContext.signal.removeEventListener('abort', cancelRequestInputs));
		}
		mutableState = { ...mutableState, request: activeRequest };
		context.check(requestContext);
		const bodyLimit = operation.execution.bodyLimit;
		if (bodyLimit !== undefined && request.body !== null) {
			const bounded = await boundedRequest(activeRequest, bodyLimit);
			if (bounded === bodyTooLarge) {
				return await finish(
					await toResponse(
						problem.create(ServerProblems.BodyTooLarge, {
							detail: `The request body exceeds ${bodyLimit} bytes.`,
							instance: new URL(request.url).pathname,
						}),
						activeRequest,
					),
				);
			}
			if (bounded === invalidBody) {
				return await finish(
					await toResponse(
						problem.create(ServerProblems.InvalidRequest, {
							detail: 'The Content-Length header is invalid.',
							instance: new URL(request.url).pathname,
						}),
						activeRequest,
					),
				);
			}
			activeRequest = bounded;
			mutableState = { ...mutableState, request: activeRequest };
		}

		const pipeline = runMiddleware(
			operation.middleware.wholeRequest,
			mutableState,
			middlewareByDefinition,
			async () =>
				await runMiddleware(
					operation.middleware.beforeValidation,
					mutableState,
					middlewareByDefinition,
					async () => await authenticateAndValidate(),
				),
		);
		const result = await raceWithSignal(pipeline, requestContext.signal);
		return await finish(await finalizeResult(operation, result, activeRequest));
	} catch (error) {
		if (request.signal.aborted) {
			if (observed) {
				await emitObservers(
					operation.service.observers,
					observers,
					serviceEvent(
						'aborted',
						operation,
						activeRequest,
						prepared,
						{ error: request.signal.reason ?? error },
					),
				);
			}
			await disposeRequest();
			throw request.signal.reason ?? new DOMException('Request aborted.', 'AbortError');
		}
		if (observed) {
			await emitObservers(
				operation.service.observers,
				observers,
				serviceEvent(
					'failed',
					operation,
					activeRequest,
					prepared,
					{ error },
				),
			);
		}
		if (error instanceof context.ContextDeadlineExceededError) {
			return await finish(
				await toResponse(
					problem.create(ServerProblems.DeadlineExceeded, {
						instance: new URL(request.url).pathname,
						cause: error,
					}),
					activeRequest,
				),
			);
		}
		return await finish(
			await toResponse(
				problem.create(
					error instanceof resource.UnavailableError ? ServerProblems.RuntimeUnavailable : ServerProblems.Internal,
					{
						instance: new URL(request.url).pathname,
						cause: error,
					},
				),
				activeRequest,
			),
		);
	}

	/**
	 * Authenticate before parsing endpoint input, then enter after-validation middleware.
	 * Admission policies wrap requirement enforcement; operation policies wrap each handler attempt.
	 * A retry repeats around-operation middleware and the handler, not authentication or input parsing.
	 *
	 * @internal
	 */
	async function authenticateAndValidate(): Promise<ServiceStageResult> {
		const authentication = await runAdapter(
			options.adapters?.authenticate,
			operation.authentication,
			mutableState,
		);
		if (authentication.result !== undefined) return authentication.result;
		mutableState = applyPatch(mutableState, authentication.patch);

		const parsed = await parseInputs(operation, activeRequest, options.requestParsing);
		if (!parsed.success) {
			const unsupported = parsed.issues.some((issue) => issue.code === 'unsupported-content-type');
			return problem.create(unsupported ? ServerProblems.UnsupportedMediaType : ServerProblems.InvalidRequest, {
				detail: unsupported
					? 'The request Content-Type is not supported by this operation.'
					: 'One or more request values are invalid.',
				instance: new URL(request.url).pathname,
				extensions: { issues: parsed.issues },
			});
		}
		mutableState = { ...mutableState, input: parsed.input };

		return await runMiddleware(
			operation.middleware.afterValidation,
			mutableState,
			middlewareByDefinition,
			async () => {
				/** Bind validated request state and requirements before admitting any retryable handler attempt. */
				const enterOperation = async (): Promise<ServiceStageResult> => {
					let executionContext = mutableState.ctx;
					// Expose validated request state as one service-specific view. Permission
					// providers can inspect it without making @okikio/authz/permission depend on HTTP.
					executionContext = context.view(executionContext, {
						service: freezeState(mutableState),
					}) as typeof executionContext;
					executionContext = requirements.bind(executionContext, operation.reachableRequirements);
					executionContext = options.requirementContext?.(
						executionContext,
						freezeState(mutableState),
						operation.reachableRequirements,
					) ?? executionContext;
					await requirements.apply(executionContext, operation.requirements);
					mutableState = { ...mutableState, ctx: executionContext };

					/** Each retry reenters only around-operation middleware and the exact endpoint handler. */
					const runAttempt = async (): Promise<ServiceStageResult> =>
						await runMiddleware(
							operation.middleware.aroundOperation,
							mutableState,
							middlewareByDefinition,
							async () =>
								await operation.handler.handle({
									request: activeRequest,
									host: options.host,
									input: mutableState.input,
									resources: createResourceResolver(
										resources,
										resourceEnvelopes.operations.get(operation)!,
										executionContext,
									),
									ctx: executionContext,
									...mutableState.requestValues,
								}),
						);
					return await runResilienceStage(operation, 'operation', mutableState, options, runAttempt);
				};

				return await runResilienceStage(operation, 'admission', mutableState, options, enterOperation);
			},
		);
	}
}

/**
 * Read each compiled input slot under transport policy, then validate it once with its endpoint schema.
 * Typed transport/schema failures become client issues; unexpected reader defects propagate as runtime faults.
 *
 * @internal
 */
async function parseInputs(
	operation: EffectiveServiceOperation,
	request: Request,
	parsing: requestWire.RequestParsingOptions | undefined,
): Promise<
	| Readonly<{ readonly success: true; readonly input: ServiceInputValues }>
	| Readonly<{ readonly success: false; readonly issues: readonly requestWire.RequestValidationDetail[] }>
> {
	const input: Partial<Record<endpoint.EndpointInputSource, unknown>> = Object.create(null);
	const issues: requestWire.RequestValidationDetail[] = [];
	const maximumBodyBytes = operation.execution.bodyLimit ?? parsing?.maximumBodyBytes;
	for (const { source, slot } of operation.execution.inputs) {
		let raw: unknown;
		try {
			const inputParsing = endpoint.isInput(slot) ? slot.parsing : undefined;
			raw = await rawInput(source, request, operation.path, {
				...(parsing ?? {}),
				...(inputParsing ?? {}),
				...(maximumBodyBytes === undefined ? {} : { maximumBodyBytes }),
			});
		} catch (error) {
			// Only typed wire failures are safe client validation issues. An arbitrary
			// reader or configuration failure may contain private provider diagnostics;
			// let the operation's Internal response retain its cause outside the body.
			if (!(error instanceof requestWire.RequestTransportError)) throw error;
			issues.push(...requestWire.validationDetails(source, error.issues));
			continue;
		}
		const result = await endpoint.match(endpoint.schemaOf(slot), raw);
		if (!result.success) {
			issues.push(...requestWire.validationDetails(source, result.issues));
			continue;
		}
		input[source] = result.value;
	}
	return issues.length === 0
		? Object.freeze({ success: true, input: Object.freeze(input) })
		: Object.freeze({ success: false, issues: Object.freeze(issues) });
}

/**
 * Accept exact declared response/problem definitions and validate their values before materialization.
 * A raw Response requires explicit rawResponse; undeclared output becomes a framework problem.
 *
 * @internal
 */
async function finalizeResult(
	operation: EffectiveServiceOperation,
	result: ServiceStageResult,
	request: Request,
): Promise<Response> {
	if (result instanceof Response) {
		if (operation.operation.rawResponse) return result;
		return await toResponse(
			problem.create(ServerProblems.UndeclaredResult, {
				instance: new URL(request.url).pathname,
				cause: new TypeError('Raw Response values require rawResponse: true on the operation.'),
			}),
			request,
		);
	}
	if (response.is(result)) {
		const definition = response.definitionOf(result);
		if (!operation.responses.includes(definition)) {
			return await toResponse(
				problem.create(ServerProblems.UndeclaredResult, {
					instance: new URL(request.url).pathname,
					cause: new TypeError(`Undeclared response ${definition.id}.`),
				}),
				request,
			);
		}
		let prepared: response.ResponseResult;
		try {
			prepared = await response.prepare(result);
		} catch (error) {
			if (!(error instanceof SchemaValidationError) && !(error instanceof TypeError)) throw error;
			return await toResponse(
				problem.create(ServerProblems.UndeclaredResult, {
					instance: new URL(request.url).pathname,
					cause: error,
				}),
				request,
			);
		}
		const notModified = operation.responses.find((candidate) => candidate.status === 304 && candidate.mode === 'empty');
		if (notModified !== undefined && response.isNotModified(request, result[2])) {
			return await toResponse(
				response.create(notModified, undefined, {
					headers: response.conditionalHeaders(result[2]),
				}),
				request,
				operation,
			);
		}
		return await toResponse(prepared, request, operation);
	}
	if (problem.is(result)) {
		const definition = problem.definitionOf(result);
		if (!operation.problems.includes(definition) && !FrameworkProblemDefinitions.includes(definition)) {
			return await toResponse(
				problem.create(ServerProblems.UndeclaredResult, {
					instance: new URL(request.url).pathname,
					cause: new TypeError(`Undeclared problem ${definition.id}.`),
				}),
				request,
			);
		}
		return await toResponse(result, request);
	}
	return await toResponse(
		problem.create(ServerProblems.UndeclaredResult, {
			instance: new URL(request.url).pathname,
			cause: new TypeError('Endpoint handler returned neither a declared tuple nor a Response.'),
		}),
		request,
	);
}

/**
 * Materialize a prepared response or problem, attach media/pagination headers, and negotiate Accept.
 * JSON uses bounded inert copying; streaming values retain their own pull and cancellation behavior.
 *
 * @internal
 */
async function toResponse(
	result: response.ResponseResult | problem.ProblemResult,
	request: Request,
	operation?: EffectiveServiceOperation,
	negotiate = true,
): Promise<Response> {
	const resolved = response.is(result)
		? response.finalize(result, {
			url: request.url,
			...(operation === undefined ? {} : { pagination: paginationParameters(operation, result[0]) }),
		})
		: { body: result[0], status: result[1], headers: result[2] };
	let body = resolved.body;
	let headers = resolved.headers;
	if (isAsyncIterable(body)) body = streamFromAsync(body);
	const contentType = responseContentType(result, headers);
	if (contentType !== undefined && !hasHeader(headers, 'Content-Type')) {
		headers = response.mergeHeaders(headers, { 'Content-Type': contentType });
	}
	if (negotiate && response.is(result) && contentType !== undefined && body !== null && body !== undefined) {
		headers = response.mergeHeaders(headers, {
			Vary: response.mergeVary(response.headerValues(headers, 'Vary')[0], 'Accept'),
		});
		try {
			requestWire.negotiateContent(request.headers.get('accept'), [contentType.split(';', 1)[0]!]);
		} catch (error) {
			if (
				error instanceof requestWire.RequestTransportError &&
				error.issues.some((issue) => issue.code === 'not-acceptable')
			) {
				return await toResponse(
					problem.create(ServerProblems.NotAcceptable, {
						detail: `This operation produces ${contentType.split(';', 1)[0]}.`,
						instance: new URL(request.url).pathname,
						extensions: { supported: [contentType.split(';', 1)[0]] },
						headers: { Vary: 'Accept' },
					}),
					request,
					undefined,
					false,
				);
			}
			throw error;
		}
	}
	let bodyInit: BodyInit | null;
	const mode = response.is(result) ? response.definitionOf(result).mode : 'body';
	if (response.isContentlessStatus(resolved.status) || mode === 'empty' || mode === 'redirect') bodyInit = null;
	else if (
		mode !== 'stream' && mode !== 'download' && mode !== 'html' && contentType !== undefined &&
		/^application\/(?:[a-z0-9!#$&^_.+-]+\+)?json(?:\s*;|$)/i.test(contentType)
	) {
		// JSON values are validated before serialization so getters, toJSON, Dates and undefined cannot silently change the wire contract.
		bodyInit = JSON.stringify(json.copy(body));
	} else if (body === null || body === undefined) bodyInit = null;
	else if (
		typeof body === 'string' || body instanceof Blob || body instanceof ArrayBuffer || ArrayBuffer.isView(body) ||
		body instanceof ReadableStream
	) {
		bodyInit = body as BodyInit;
	} else {
		bodyInit = JSON.stringify(body);
	}
	return new Response(bodyInit, {
		status: resolved.status,
		headers: response.toHeaders(headers),
	});
}

/** Measure response availability. Body streaming and request cleanup retain their existing owners. */
async function observeOperation<Host extends object, Values extends ServiceRequestValues>(
	operation: EffectiveServiceOperation,
	request: Request,
	resources: ResourceCollection,
	serviceContext: Context,
	middlewareByDefinition: ReadonlyMap<MiddlewareDefinition, MiddlewareHandler>,
	resourceEnvelopes: ResourceEnvelopesType,
	observers: ReadonlyMap<ServiceObserverDefinition, ServiceObserverHandler>,
	options: CreateServiceOptions<Host, Values>,
): Promise<Response> {
	return await telemetry.get(serviceContext).span('server.request', { method: request.method }, async (observation) => {
		const result = await serveOperation(
			operation,
			request,
			resources,
			serviceContext,
			middlewareByDefinition,
			resourceEnvelopes,
			observers,
			options,
		);
		if (result.status >= 500) observation.fail(new Error(`Server response failed with status ${result.status}.`));
		return result;
	});
}
