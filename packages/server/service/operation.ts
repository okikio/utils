import * as http from '../http/mod.ts';
import * as context from '@okikio/context';
import type { Context } from '@okikio/context';
import type { MiddlewareDefinition, MiddlewareHandler } from '../middleware/mod.ts';
import * as problem from '@okikio/http/problem';
import * as response from '@okikio/http/response';
import type { ResourceCollection } from '@okikio/capability/resource';
import * as resource from '@okikio/capability/resource';
import * as requestWire from '@okikio/http/request';
import * as requirements from '@okikio/capability/requirement';
import { ServerProblems } from '../problems.ts';
import type {
	CreateServiceOptions,
	EffectiveServiceOperation,
	ServiceObserverDefinition,
	ServiceObserverEventKind,
	ServiceObserverHandler,
	ServiceRequestValues,
	ServiceStageResult,
} from './types.ts';
import * as telemetry from '@okikio/telemetry/instrument';
import { createResourceResolver, type ResourceEnvelopesType } from './resources.ts';
import {
	emitObservers,
	normalizeError,
	type PreparedServiceRequestType,
	prepareRequest,
	raceWithSignal,
	serviceEvent,
	ServiceRequestSetupError,
} from './requests.ts';
import { bodyTooLarge, boundedRequest, emptyValuePatch, invalidBody } from './body.ts';
import {
	applyPatch,
	freezeState,
	type MutableServiceRequestState,
	runAdapter,
	runMiddleware,
	runResilienceStage,
} from './stages.ts';
import { finalizeResult, parseInputs, toResponse } from './responses.ts';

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
			let kind: ServiceObserverEventKind;
			if (completion.outcome === 'completed') kind = 'completed';
			else if (completion.outcome === 'cancelled') kind = 'aborted';
			else kind = 'failed';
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
					executionContext = requirements.attach(executionContext, operation.reachableRequirements);
					executionContext = options.requirementContext?.(
						executionContext,
						freezeState(mutableState),
						operation.reachableRequirements,
					) ?? executionContext;
					await requirements.check(executionContext, operation.requirements);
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
export { observeOperation };
