/**
 * The Worker side of a thread protocol: `serve()` answers requests, notices and reverse calls inside the Worker.
 *
 * @module
 */
import * as codec from '@okikio/schema/codec';
import * as protocolCore from '../protocol.ts';
import { maximum, Session } from '../session.ts';
import { Budget } from '../budget.ts';
import { resume, wait } from '../protocol.ts';
import * as contextCore from '@okikio/context';
import type {
	RawWorkerScope,
	WorkerMessageEvent,
	WorkerMessageOptions,
	WorkerReply,
	WorkerRequestControl,
	WorkerServeOptions,
	WorkerServer,
	WorkerTransferable,
} from './types.ts';
import { WorkerFaultError, WorkerProtocolError, WorkerStoppedError } from './errors.ts';
import { assertId, isRecord, reply, serializeFault } from './values.ts';
/** Worker-side reverse call waiting for one correlated parent response. */
interface PendingCall<Response> {
	/** Resolve one Worker-to-host reverse call with the validated host response. */
	readonly resolve: (value: Response) => void;
	/** Reject the reverse call when the host reports a fault or the Worker stops. */
	readonly reject: (reason: unknown) => void;
}
/** Cooperative pause state owned by one active Worker request. */
type PauseState = protocolCore.Pause;
/** Worker-side state that remains live until one request runner and its owned reverse calls settle. */
interface ActiveRequest<CallResponse> {
	/** Owned Worker request context restored from the caller snapshot. */
	readonly ctx: contextCore.Owned;
	/** Cooperative pause state shared by every checkpoint in this request. */
	readonly pause: PauseState;
	/** Reverse calls awaiting matching host call-result messages. */
	readonly calls: Map<string, PendingCall<CallResponse>>;
	/** Request-handler settlement used to make Worker shutdown wait for owned work. */
	readonly settled: Promise<void>;
}
/** Worker-side owner for restored request contexts and correlated reverse calls. */
class Server<Request, Response, Notice, CallRequest, CallResponse> {
	/** Handshake belongs to this exact raw transport, not to an application request. */
	readonly #session: Session;
	/** Logical payload cost owner, independent from native postMessage queue memory. */
	readonly #budget: Budget;
	/** Hard count checked before invoking an external payload codec. */
	readonly #maximumRequests: number;
	readonly #options: WorkerServeOptions<Request, Response, Notice, CallRequest, CallResponse>;
	readonly #scope: RawWorkerScope;
	readonly #active = new Map<string, ActiveRequest<CallResponse>>();
	readonly #ended = new Map<string, ReturnType<typeof setTimeout>>();
	readonly #createCallId: () => string;
	#state: 'active' | 'stopping' | 'stopped' = 'active';
	#stopPromise: Promise<void> | undefined;
	#resolveClosed: (() => void) | undefined;
	#rejectClosed: ((error: unknown) => void) | undefined;
	readonly #closed: Promise<void>;
	readonly server: WorkerServer;

	/** Stable message listener retained so shutdown can detach the Worker-global scope exactly once. */
	readonly #message = (event: WorkerMessageEvent): void => {
		void this.#receive(event.data).catch((error) => {
			const fault = error instanceof Error
				? error
				: new WorkerProtocolError('Worker request processing failed.', error);
			void this.#fault(fault).catch(() => {});
		});
	};

	/** Deserialization failure invalidates correlation because the original frame identity is unavailable. */
	readonly #messageError = (event: WorkerMessageEvent): void => {
		void this.#fault(new WorkerProtocolError('Parent message could not be deserialized.', event.data)).catch(() => {});
	};

	constructor(options: WorkerServeOptions<Request, Response, Notice, CallRequest, CallResponse>) {
		this.#options = options;
		this.#session = new Session(options.protocol.compatibility);
		this.#budget = new Budget(options.budget);
		this.#maximumRequests = maximum(options.maximumRequests);
		this.#scope = options.scope ?? getWorkerScope();
		this.#createCallId = options.callId ?? (() => crypto.randomUUID());
		this.#closed = new Promise<void>((resolve, reject) => {
			this.#resolveClosed = resolve;
			this.#rejectClosed = reject;
		});
		void this.#closed.catch(() => {});
		this.#scope.addEventListener('message', this.#message);
		this.#scope.addEventListener('messageerror', this.#messageError);
		this.server = Object.freeze({
			closed: this.#closed,
			stop: (reason?: unknown) => this.#close(reason),
			[Symbol.asyncDispose]: () => this.#close('Worker server was disposed.'),
		});
	}

	/** Route one parent frame without allowing one message class to impersonate another. */
	async #receive(message: unknown): Promise<void> {
		const charge = this.#budget.hold(message);
		try {
			await this.#read(message);
		} finally {
			charge.close();
		}
	}
	/** Read one already budgeted envelope under this transport's actual lifecycle rules. */
	async #read(message: unknown): Promise<void> {
		if (this.#state === 'stopped') return;
		if (!isRecord(message) || typeof message.type !== 'string') {
			await this.#fault(new WorkerProtocolError('Parent sent a non-envelope message.', message));
			return;
		}

		if (message.type === 'hello') {
			this.#session.receive(message.protocol);
			this.#post({ type: 'hello', protocol: this.#session.offer });
			return;
		}
		if (message.type === 'request') {
			this.#session.check();
			if (this.#active.size >= this.#maximumRequests) throw new RangeError('Worker server exceeds maximumRequests.');
			if (this.#state !== 'active') {
				this.#post(Object.freeze({
					type: 'fault',
					...(typeof message.id === 'string' ? { id: message.id } : {}),
					fault: serializeFault(new WorkerStoppedError('Worker server is stopping.')),
				}));
				return;
			}
			await this.#start(message);
			return;
		}

		if (message.type === 'shutdown') {
			await this.#close(message.reason, true);
			return;
		}

		if (typeof message.id !== 'string') {
			await this.#fault(new WorkerProtocolError(`${message.type} envelope is missing a request ID.`, message));
			return;
		}
		const requestId = message.id;
		const request = this.#active.get(requestId);

		// A parent response can race cancellation after the Worker has already
		// released local request state. Ignore that late response rather than
		// invalidating an otherwise healthy Worker correlation channel.
		if (
			request === undefined && this.#ended.has(requestId) &&
			(['call-result', 'call-fault', 'cancel', 'pause', 'resume'].includes(message.type))
		) {
			return;
		}
		if (request === undefined) {
			await this.#fault(new WorkerProtocolError(`Unknown active request ID ${JSON.stringify(requestId)}.`, message));
			return;
		}

		if (message.type === 'cancel') {
			contextCore.cancel(request.ctx, message.reason);
			resume(request.pause);
			return;
		}
		if (message.type === 'pause') {
			request.pause.paused = true;
			return;
		}
		if (message.type === 'resume') {
			resume(request.pause);
			return;
		}
		if (message.type === 'call-result' || message.type === 'call-fault') {
			await this.#settleCall(requestId, request, message);
			return;
		}

		await this.#fault(
			new WorkerProtocolError(`Unsupported parent message type ${JSON.stringify(message.type)}.`, message),
		);
	}

	/** Reserve one request identity and cleanup lifetime before asynchronous validation. */
	async #start(message: Record<string, unknown>): Promise<void> {
		if (typeof message.id !== 'string') {
			await this.#fault(new WorkerProtocolError('Request envelope is missing a request ID.', message));
			return;
		}
		const requestId = message.id;
		try {
			assertId(requestId, 'Worker request');
		} catch (error) {
			await this.#fault(
				error instanceof Error ? error : new WorkerProtocolError('Worker request ID is invalid.', message),
			);
			return;
		}
		if (this.#active.has(requestId)) {
			await this.#fault(new WorkerProtocolError(`Request ID ${JSON.stringify(requestId)} is already active.`, message));
			return;
		}
		this.#forget(requestId);
		if (!contextCore.isSnapshot(message.context)) {
			await this.#fault(new WorkerProtocolError('Request context snapshot is invalid.', message.context));
			return;
		}

		let requestCtx: contextCore.Owned;
		try {
			requestCtx = contextCore.restore(message.context);
		} catch (error) {
			this.#post(Object.freeze({ type: 'fault', id: requestId, fault: serializeFault(error) }));
			return;
		}

		const pause: PauseState = { paused: false, waiters: new Set() };
		const calls = new Map<string, PendingCall<CallResponse>>();
		// Reserve correlation before calling user validation. Controls and shutdown
		// must see this request even when its schema waits for external work.
		const settled = Promise.resolve().then(() => this.#run(requestId, message.request, requestCtx, pause, calls));
		this.#active.set(requestId, { ctx: requestCtx, pause, calls, settled });
		await settled;
	}

	/** Execute one request while preserving terminal-result, notice, and reverse-call authority separately. */
	async #run(
		requestId: string,
		input: unknown,
		requestCtx: contextCore.Owned,
		pause: PauseState,
		calls: Map<string, PendingCall<CallResponse>>,
	): Promise<void> {
		const askParent = async (callRequest: CallRequest, messageOptions: WorkerMessageOptions = {}) => {
			const contract = this.#options.protocol.call;
			if (contract === undefined) {
				throw new WorkerProtocolError(
					'This Worker protocol does not declare reverse calls.',
				);
			}
			contextCore.check(requestCtx);
			const validated = await codec.write(contract.request, callRequest);
			const callId = this.#createCallId();
			assertId(callId, 'Worker reverse call');
			if (calls.has(callId)) {
				throw new WorkerProtocolError(
					`Reverse call ID ${JSON.stringify(callId)} is already active.`,
				);
			}

			const result = new Promise<CallResponse>((resolve, reject) => calls.set(callId, { resolve, reject }));
			try {
				this.#post(
					Object.freeze({ type: 'call', id: requestId, callId, request: validated }),
					messageOptions.transfer,
				);
				return await contextCore.observe(requestCtx.signal, result);
			} finally {
				calls.delete(callId);
			}
		};
		const control = Object.freeze(
			{
				checkpoint: async () => {
					contextCore.check(requestCtx);
					if (pause.paused) await wait(requestCtx, pause);
					contextCore.check(requestCtx);
				},
				notify: async (notice: Notice, messageOptions: WorkerMessageOptions = {}) => {
					if (this.#options.protocol.notice === undefined) {
						throw new WorkerProtocolError('This Worker protocol does not declare notices.');
					}
					contextCore.check(requestCtx);
					const validated = await codec.write(this.#options.protocol.notice, notice);
					contextCore.check(requestCtx);
					this.#post(Object.freeze({ type: 'notice', id: requestId, notice: validated }), messageOptions.transfer);
				},
				request: askParent,
				call: askParent,
				askParent: askParent,
			} satisfies WorkerRequestControl<Notice, CallRequest, CallResponse>,
		);

		const completed = await protocolCore.settle(requestCtx, async () => {
			const request = await codec.read(this.#options.protocol.request, input);
			contextCore.check(requestCtx);
			const handled = await this.#options.run(request, requestCtx, control);
			contextCore.check(requestCtx);
			const response = isReply(handled) ? handled.response : handled;
			const validated = await codec.write(this.#options.protocol.response, response);
			return reply(validated, isReply(handled) ? handled.transfer : undefined);
		}, () => {
			resume(pause);
			for (const entry of calls.values()) {
				entry.reject(new WorkerStoppedError('Worker request ended before reverse-call completion.'));
			}
			calls.clear();
		}, this.#options.protocol.failure);
		this.#active.delete(requestId);
		this.#remember(requestId);
		if (completed.type === 'result') {
			this.#post({ type: 'result', id: requestId, response: completed.value.response }, completed.value.transfer);
		} else this.#post({ ...completed, id: requestId });
	}

	/** Settle one Worker-to-parent call only when both request and call identities still match. */
	async #settleCall(
		requestId: string,
		request: ActiveRequest<CallResponse>,
		message: Record<string, unknown>,
	): Promise<void> {
		if (typeof message.callId !== 'string') {
			await this.#fault(new WorkerProtocolError('Reverse-call response is missing a call ID.', message));
			return;
		}
		const callId = message.callId;
		const entry = request.calls.get(callId);
		if (entry === undefined) {
			await this.#fault(
				new WorkerProtocolError(
					`Unknown reverse call ID ${JSON.stringify(callId)} for request ${JSON.stringify(requestId)}.`,
					message,
				),
			);
			return;
		}

		if (message.type === 'call-fault') {
			request.calls.delete(callId);
			entry.reject(new WorkerFaultError(message.fault));
			return;
		}
		const contract = this.#options.protocol.call;
		if (contract === undefined) {
			await this.#fault(
				new WorkerProtocolError('Parent returned a reverse-call result for a protocol without reverse calls.', message),
			);
			return;
		}
		try {
			const value = await codec.read(contract.response, message.response);
			request.calls.delete(callId);
			entry.resolve(value);
		} catch (error) {
			await this.#fault(
				error instanceof Error ? error : new WorkerProtocolError('Reverse-call response validation failed.', message),
			);
		}
	}

	/** Invalidate the Worker-side protocol when correlation can no longer be trusted. */
	async #fault(error: Error): Promise<void> {
		if (this.#state === 'stopped') return;
		try {
			this.#post(Object.freeze({ type: 'fault', fault: serializeFault(error) }));
		} catch {
			// The parent is already unreachable. Local shutdown still owns cleanup.
		}
		await this.#close(error);
	}

	/** Publish cooperative shutdown before cancelling request signals that may synchronously reenter. */
	#close(reason?: unknown, acknowledge = false): Promise<void> {
		if (this.#stopPromise !== undefined) return this.#stopPromise;
		const completion = Promise.withResolvers<void>();
		this.#stopPromise = completion.promise;
		void this.#stop(reason, acknowledge).then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/** Stop admission, cancel active requests, join them, and then detach the Worker scope. */
	async #stop(reason: unknown, acknowledge: boolean): Promise<void> {
		if (this.#state === 'stopped') return;
		this.#state = 'stopping';
		for (const request of this.#active.values()) {
			contextCore.cancel(request.ctx, reason);
			resume(request.pause);
		}
		await Promise.allSettled([...this.#active.values()].map((request) => request.settled));
		let failed = false, failure: unknown;
		try {
			await this.#options.finalize?.();
		} catch (error) {
			failed = true;
			failure = error;
		}
		this.#state = 'stopped';
		this.#scope.removeEventListener('message', this.#message);
		this.#scope.removeEventListener('messageerror', this.#messageError);
		for (const requestId of this.#ended.keys()) this.#forget(requestId);
		if (acknowledge && !failed) {
			try {
				this.#post(Object.freeze({ type: 'stopped' }));
			} catch {
				// Parent-side timeout owns forced termination when acknowledgement fails.
			}
		}
		if (failed) this.#rejectClosed?.(failure);
		else this.#resolveClosed?.();
		this.#resolveClosed = undefined;
		this.#rejectClosed = undefined;
		if (failed) throw failure;
	}

	/** Post one protocol frame while preserving any explicit transfer ownership. */
	#post(message: unknown, transfer?: readonly WorkerTransferable[]): void {
		const charge = this.#budget.hold(message, transfer);
		try {
			this.#send(message, transfer);
		} finally {
			charge.close();
		}
	}
	/** Native postMessage completes transfer admission synchronously; its hidden queue remains host-owned. */
	#send(message: unknown, transfer?: readonly WorkerTransferable[]): void {
		if (transfer === undefined || transfer.length === 0) this.#scope.postMessage(message);
		else this.#scope.postMessage(message, transfer);
	}

	/** Keep recently ended request identities long enough to ignore raced reverse-call responses. */
	#remember(requestId: string): void {
		this.#forget(requestId);
		this.#ended.set(requestId, setTimeout(() => this.#forget(requestId), 60_000));
	}

	/** Remove one recently ended request identity and its cleanup timer. */
	#forget(requestId: string): void {
		const timer = this.#ended.get(requestId);
		if (timer !== undefined) clearTimeout(timer);
		this.#ended.delete(requestId);
	}
}
/**
 * Serve one validated Worker protocol inside a Worker thread.
 *
 * Every request restores a new local context. Cancellation crosses the Worker
 * seam as a control frame instead of a serialized `AbortSignal`. Pause is
 * cooperative: `control.checkpoint()` waits while paused, but an indivisible
 * provider call is allowed to finish before the next checkpoint.
 *
 * Notices never settle a request. Reverse calls are correlated request/result
 * work back to the parent and can be used for host-owned services such as
 * permission decisions or effect acceptance.
 *
 * @example
 * ```ts
 * await using server = worker.serve({
 *   protocol: ActivityProtocol,
 *   async run(request, ctx, control) {
 *     await control.checkpoint();
 *     await control.notify({ phase: 'started' });
 *     return runActivity(request, ctx);
 *   },
 * });
 * ```
 */
export function serve<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	options: WorkerServeOptions<Request, Response, Notice, CallRequest, CallResponse>,
): WorkerServer {
	return new Server(options).server;
}
/** Return the current Worker global scope after verifying the required message operations exist. */
function getWorkerScope(): RawWorkerScope {
	const value = globalThis as Partial<RawWorkerScope>;
	if (
		typeof value.postMessage !== 'function' || typeof value.addEventListener !== 'function' ||
		typeof value.removeEventListener !== 'function'
	) {
		throw new TypeError('The current runtime does not expose a Worker global message scope.');
	}
	return value as RawWorkerScope;
}
/** Narrow an explicit transfer response without treating ordinary objects as transport metadata. */
function isReply<Response>(value: Response | WorkerReply<Response>): value is WorkerReply<Response> {
	return isRecord(value) && value.kind === 'worker-reply' && Array.isArray(value.transfer);
}
