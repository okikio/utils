/**
 * Call a standard Worker with validated, correlated requests instead of a hand-built postMessage listener. Correlation, reverse calls, cancellation and shutdown need distinct authority even when messages race.
 *
 * Save the second module beside the first. Start with request/result, then add notices for progress and reverse calls for host-owned policy. A notice is not completion. Transfer lists move ownership of transferable data; they do not move arbitrary resources. Pause is cooperative and requires handler checkpoints. Cancellation can stop waiting for a schema, but an external validator still owns its resources. The parent owns Worker shutdown; each request has its own cancellation and cleanup lifetime.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as worker from '@okikio/worker/thread';
 * import * as schema from '@okikio/schema';
 * await using ctx = context.create({ id: 'thread-owner' });
 * await using thread = worker.open(ctx, {
 *   module: new URL('./thread.ts', import.meta.url),
 *   protocol: worker.protocol({ request: schema.string(), response: schema.string() }),
 * });
 * console.log(await thread.request(ctx, 'hello'));
 * ```
 *
 * @module
 */
import * as codec from '@okikio/schema/codec';
import * as protocolCore from '../protocol.ts';
import { maximum, Session } from '../session.ts';
import { Budget } from '../budget.ts';

import { EventBus } from '@okikio/observables/events';
import { observe } from '@okikio/telemetry/observe';
import * as contextCore from '@okikio/context';
import type { Context } from '@okikio/context';
import * as failure from '@okikio/result/failure';
import * as faultCore from '@okikio/result/fault';
import type { Encoded as EncodedFailure } from '@okikio/result/failure';

import type {
	RawWorker,
	WorkerErrorEvent,
	WorkerEventType,
	WorkerFactoryOptions,
	WorkerHandle,
	WorkerMessageEvent,
	WorkerOpenOptions,
	WorkerProtocol,
	WorkerProtocolOptions,
	WorkerRequestEnvelope,
	WorkerRequestOptions,
	WorkerTransferable,
} from './types.ts';
import { WorkerFailureError, WorkerFaultError, WorkerProtocolError, WorkerStoppedError } from './errors.ts';
import { assertId, isRecord, serializeFault } from './values.ts';
export { serve } from './server.ts';
export { reply } from './values.ts';

/** Parent-side state for one correlated request that has not reached a terminal response. */
interface Pending<Response> {
	/** Request bytes remain charged through cancellation until the actual cleanup receipt. */
	readonly releaseBytes: () => void;
	/** Request context whose cancellation is forwarded to the matching Worker request. */
	readonly ctx: Context;
	readonly resolve: (value: Response) => void;
	readonly reject: (reason: unknown) => void;
	readonly unlink: () => void;
	/** True only after the request has entered the remote transport. */
	sent: boolean;
	/** Cancellation reserves the request until its release receipt or host retirement. */
	cancelling: boolean;
	/** Bounded cancellation fallback, cleared on every terminal transition. */
	timer?: ReturnType<typeof setTimeout>;
}

/** Define one immutable validated Worker protocol. */
export function protocol<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	input: WorkerProtocolOptions<Request, Response, Notice, CallRequest, CallResponse>,
): WorkerProtocol<Request, Response, Notice, CallRequest, CallResponse> {
	return protocolCore.define(input);
}

/** Parent-side owner for one raw Worker, its request correlations, and shutdown lifecycle. */
class Handle<Request, Response, Notice, CallRequest, CallResponse> {
	/** Handshake belongs to this exact raw transport, not to an application request. */
	readonly #session: Session;
	/** Logical payload cost owner, independent from native postMessage queue memory. */
	readonly #budget: Budget;
	/** Hard count checked before invoking an external payload codec. */
	readonly #maximumRequests: number;
	readonly #ctx: Context;
	readonly #options: WorkerOpenOptions<Request, Response, Notice, CallRequest, CallResponse>;
	readonly #id: string;
	readonly #raw: RawWorker;
	readonly #events = new EventBus<WorkerEventType>();
	/** Correlate sent requests until their terminal frame or joined thread termination. */
	readonly #pending = new Map<string, Pending<Response>>();
	/** Admission owns IDs before a validated request is sent to the Worker. */
	readonly #admitting = new Map<string, AbortController>();
	readonly #createRequestId: () => string;
	readonly #shutdownMs: number;
	readonly #cancelMs: number;
	/** One joined raw termination shared by every failure and shutdown path. */
	#finishPromise: Promise<void> | undefined;
	#state: 'active' | 'stopping' | 'stopped' = 'active';
	#stopPromise: Promise<void> | undefined;
	#resolveStopped: (() => void) | undefined;
	readonly #stopped: Promise<void>;
	/** Published independently from the cooperative stopped-frame handshake. */
	readonly #termination = Promise.withResolvers<import('./types.ts').WorkerTerminationType>();
	readonly handle: WorkerHandle<Request, Response>;

	/** Stable response listener retained until the raw Worker transport is terminated. */
	readonly #message = (event: WorkerMessageEvent): void => void this.#receive(event.data);

	/** A raw Worker error destroys correlation authority for every pending request. */
	readonly #error = (event: WorkerErrorEvent): void =>
		this.#invalidate(new WorkerFaultError(event.error ?? event.message));

	/** Deserialization failure destroys correlation because no trustworthy request identity remains. */
	readonly #messageError = (event: WorkerMessageEvent): void =>
		this.#invalidate(new WorkerProtocolError('Worker message could not be deserialized.', event.data));

	/** Owner-context cancellation stops the complete Worker handle rather than only one child request. */
	readonly #abort = (): void => void this.#close(this.#ctx.signal.reason).catch(() => {});

	constructor(ctx: Context, options: WorkerOpenOptions<Request, Response, Notice, CallRequest, CallResponse>) {
		contextCore.check(ctx);
		this.#ctx = ctx;
		this.#options = options;
		this.#session = new Session(options.protocol.compatibility);
		this.#budget = new Budget(options.budget);
		this.#maximumRequests = maximum(options.maximumRequests);
		this.#id = options.id ?? crypto.randomUUID();
		assertId(this.#id, 'Worker');
		this.#shutdownMs = options.shutdownMs ?? 1_000;
		if (!Number.isSafeInteger(this.#shutdownMs) || this.#shutdownMs < 0) {
			throw new TypeError('shutdownMs must be a non-negative safe integer.');
		}
		this.#cancelMs = options.cancelMs ?? this.#shutdownMs;
		if (!Number.isSafeInteger(this.#cancelMs) || this.#cancelMs < 0) {
			throw new TypeError('cancelMs must be a non-negative safe integer.');
		}
		const createRaw = options.create ?? createWorker;
		this.#raw = createRaw(options.module, {
			type: 'module',
			...(options.name === undefined ? {} : { name: options.name }),
		});
		this.#createRequestId = options.requestId ?? (() => crypto.randomUUID());

		this.#stopped = new Promise<void>((resolve) => this.#resolveStopped = resolve);
		this.#raw.addEventListener('message', this.#message);
		this.#raw.addEventListener('error', this.#error);
		this.#raw.addEventListener('messageerror', this.#messageError);
		this.#events.emit(Object.freeze({ type: 'opened', id: this.#id }));
		this.handle = Object.freeze({
			id: this.#id,
			closed: this.#termination.promise,
			events: observe(this.#events.events),
			request: (requestCtx: Context, request: Request, requestOptions?: WorkerRequestOptions) =>
				this.#request(requestCtx, request, requestOptions),
			pause: (requestId: string) => this.#pause(requestId),
			resume: (requestId: string) => this.#resume(requestId),
			stop: (reason?: unknown) => this.#close(reason),
			[Symbol.asyncDispose]: () => this.#close('Worker handle was disposed.'),
		});
		this.#ctx.signal.addEventListener('abort', this.#abort, { once: true });
	}

	/** Check outgoing control and reverse-call frames; RPC requests already own their retained reservation. */
	#post(message: unknown, transfer?: readonly WorkerTransferable[]): void {
		const charge = isRecord(message) && message.type === 'request' ? undefined : this.#budget.hold(message, transfer);
		try {
			this.#raw.postMessage(message, transfer);
		} finally {
			charge?.close();
		}
	}

	/** Validate, correlate, and send one request while forwarding its cancellation independently. */
	async #request(requestCtx: Context, request: Request, requestOptions: WorkerRequestOptions = {}): Promise<Response> {
		contextCore.check(requestCtx);
		if (this.#state !== 'active') throw new WorkerStoppedError();
		if (this.#admitting.size + this.#pending.size >= this.#maximumRequests) {
			throw new RangeError('Worker exceeds maximumRequests.');
		}
		const requestId = requestOptions.id ?? this.#createRequestId();
		assertId(requestId, 'Worker request');
		if (this.#admitting.has(requestId) || this.#pending.has(requestId)) {
			throw new TypeError(`Worker request ID ${JSON.stringify(requestId)} is already active.`);
		}
		const snapshot = contextCore.snapshot(requestCtx);
		const charge = this.#budget.hold(
			{ type: 'request', id: requestId, context: snapshot, request },
			requestOptions.transfer,
		);
		let retained = false;
		const admission = new AbortController();
		this.#admitting.set(requestId, admission);
		try {
			const signal = AbortSignal.any([requestCtx.signal, admission.signal]);
			await contextCore.observe(signal, this.#session.begin((message) => this.#post(message)));
			const validated = await contextCore.observe(signal, codec.write(this.#options.protocol.request, request));
			contextCore.check(requestCtx);
			if (this.#state !== 'active') throw new WorkerStoppedError();
			const envelope = Object.freeze(
				{
					type: 'request',
					id: requestId,
					context: snapshot,
					request: validated,
				} satisfies WorkerRequestEnvelope<unknown>,
			);
			charge.replace(envelope, requestOptions.transfer);
			const response = new Promise<Response>((resolve, reject) => {
				const abort = () => this.#cancel(requestId, requestCtx);
				const unlink = () => requestCtx.signal.removeEventListener('abort', abort);
				retained = true;
				this.#pending.set(requestId, {
					releaseBytes: charge.close,
					ctx: requestCtx,
					resolve,
					reject,
					unlink,
					sent: false,
					cancelling: false,
				});
				requestCtx.signal.addEventListener('abort', abort, { once: true });
				if (requestCtx.signal.aborted) abort();
			});
			this.#admitting.delete(requestId);
			if (!this.#pending.has(requestId)) return await response;
			try {
				this.#pending.get(requestId)!.sent = true;
				this.#post(envelope, requestOptions.transfer);
				this.#events.emit(Object.freeze({ type: 'request', id: requestId }));
			} catch (error) {
				this.#settle(requestId, (entry) => entry.reject(error));
			}
			return await response;
		} catch (error) {
			if (this.#admitting.has(requestId)) contextCore.check(requestCtx);
			throw error;
		} finally {
			if (this.#admitting.get(requestId) === admission) this.#admitting.delete(requestId);
			if (!retained) charge.close();
		}
	}

	/** Keep cancelled requests reserved until remote cleanup acknowledges release. */
	#cancel(requestId: string, requestCtx: Context): void {
		const current = this.#pending.get(requestId);
		if (current === undefined || current.cancelling) return;
		current.cancelling = true;
		current.unlink();
		if (!current.sent) {
			this.#settle(requestId, (entry) => entry.reject(new contextCore.ContextCancelledError(requestCtx.signal.reason)));
			return;
		}
		current.timer = setTimeout(() => {
			this.#invalidate(new WorkerStoppedError('Cancelled request did not finish cleanup within cancelMs.'));
		}, this.#cancelMs);
		try {
			this.#post({ type: 'cancel', id: requestId, reason: faultCore.encode(requestCtx.signal.reason) });
		} catch (error) {
			this.#invalidate(new WorkerFaultError(error));
		}
		this.#events.emit(Object.freeze({ type: 'cancelled', id: requestId }));
	}

	/** Cooperatively pause one currently owned request at its next Worker checkpoint. */
	#pause(requestId: string): void {
		this.#assert(requestId, 'pause');
		this.#post(Object.freeze({ type: 'pause', id: requestId }));
		this.#events.emit(Object.freeze({ type: 'paused', id: requestId }));
	}

	/** Release one currently owned request from its next Worker checkpoint. */
	#resume(requestId: string): void {
		this.#assert(requestId, 'resume');
		this.#post(Object.freeze({ type: 'resume', id: requestId }));
		this.#events.emit(Object.freeze({ type: 'resumed', id: requestId }));
	}

	/** Publish shutdown before synchronous event observers or admission cancellation can request it again. */
	#close(reason?: unknown): Promise<void> {
		if (this.#stopPromise !== undefined) return this.#stopPromise;
		const completion = Promise.withResolvers<void>();
		this.#stopPromise = completion.promise;
		void this.#stop(reason).then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/** Ask the Worker to stop cooperatively, then force termination after the configured grace period. */
	async #stop(reason?: unknown): Promise<void> {
		if (this.#state === 'stopped') return;
		this.#state = 'stopping';
		for (const admission of this.#admitting.values()) admission.abort(new WorkerStoppedError(reason));
		this.#events.emit(Object.freeze({ type: 'stopping', ...(reason === undefined ? {} : { reason }) }));
		try {
			this.#post(Object.freeze({ type: 'shutdown', ...(reason === undefined ? {} : { reason }) }));
		} catch {
			// Forced termination below still owns cleanup when the channel is already broken.
		}
		const cooperative = await contextCore.settles(this.#stopped, this.#shutdownMs);
		await this.#finish(reason, !cooperative);
	}

	/** Route Worker output while keeping optional messages separate from terminal settlement. */
	async #receive(message: unknown): Promise<void> {
		const charge = isRecord(message) && message.type === 'call' ? undefined : this.#budget.hold(message);
		try {
			await this.#read(message);
		} finally {
			charge?.close();
		}
	}
	/** Read one already budgeted envelope under this transport's actual lifecycle rules. */
	async #read(message: unknown): Promise<void> {
		if (!isRecord(message) || typeof message.type !== 'string') {
			this.#invalidate(new WorkerProtocolError('Worker sent a non-envelope message.', message));
			return;
		}
		if (message.type === 'stopped') {
			if (this.#state === 'active') {
				this.#invalidate(new WorkerStoppedError('Worker stopped without a shutdown request.'));
				return;
			}
			this.#resolveStopped?.();
			this.#resolveStopped = undefined;
			return;
		}
		if (message.type === 'hello') {
			this.#session.receive(message.protocol);
			return;
		}
		if (message.type === 'fault' && message.id === undefined) {
			this.#invalidate(new WorkerFaultError(message.fault));
			return;
		}
		if (typeof message.id !== 'string') {
			this.#invalidate(new WorkerProtocolError('Worker response is missing a request ID.', message));
			return;
		}
		const requestId = message.id;
		const entry = this.#pending.get(requestId);
		if (entry === undefined) {
			this.#invalidate(
				new WorkerProtocolError(`Worker responded with unknown request ID ${JSON.stringify(requestId)}.`, message),
			);
			return;
		}

		try {
			if (
				message.type === 'cancelled' || (entry.cancelling && (message.type === 'result' || message.type === 'failure'))
			) {
				this.#settle(
					requestId,
					(current) =>
						current.reject(
							current.cancelling || this.#state === 'active'
								? new contextCore.ContextCancelledError(current.ctx.signal.reason)
								: new WorkerStoppedError(),
						),
				);
				return;
			}
			if (entry.cancelling && (message.type === 'notice' || message.type === 'call')) return;
			if (message.type === 'notice') {
				await this.#notice(requestId, entry, message);
				return;
			}
			if (message.type === 'call') {
				await this.#call(requestId, entry, message);
				return;
			}
			if (message.type === 'result') {
				const value = await codec.read(this.#options.protocol.response, message.response);
				this.#settle(requestId, (current) => current.resolve(value));
				this.#events.emit(Object.freeze({ type: 'result', id: requestId }));
				return;
			}
			if (message.type === 'failure') {
				const encoded = this.#options.protocol.failure === undefined
					? assertEncodedFailure(message.failure)
					: await codec.read(this.#options.protocol.failure, message.failure);
				this.#settle(requestId, (current) => current.reject(new WorkerFailureError(encoded)));
				this.#events.emit(Object.freeze({ type: 'failure', id: requestId, failureId: encoded.id }));
				return;
			}
			if (message.type === 'fault') {
				this.#settle(requestId, (current) => current.reject(new WorkerFaultError(message.fault)));
				this.#events.emit(Object.freeze({ type: 'fault', id: requestId, reason: message.fault }));
				return;
			}
			this.#invalidate(
				new WorkerProtocolError(`Unsupported Worker response type ${JSON.stringify(message.type)}.`, message),
			);
		} catch (error) {
			this.#invalidate(
				error instanceof Error ? error : new WorkerProtocolError('Worker response validation failed.', message),
			);
		}
	}

	/** Validate and forward one non-terminal notice without giving the observer terminal authority. */
	async #notice(requestId: string, entry: Pending<Response>, message: Record<string, unknown>): Promise<void> {
		if (this.#options.protocol.notice === undefined) {
			this.#invalidate(new WorkerProtocolError('Worker emitted a notice for a protocol without notices.', message));
			return;
		}
		const notice = await codec.read(this.#options.protocol.notice, message.notice);
		this.#events.emit(Object.freeze({ type: 'notice', id: requestId }));
		if (this.#options.notice !== undefined) {
			// Observation callbacks cannot decide request correctness. A failing
			// observer is therefore isolated from terminal request settlement.
			void Promise.resolve(this.#options.notice(notice, entry.ctx, requestId)).catch(() => {});
		}
	}

	/** Answer one Worker-to-parent call without treating the answer as the terminal request response. */
	async #call(requestId: string, entry: Pending<Response>, message: Record<string, unknown>): Promise<void> {
		const charge = this.#budget.hold(message);
		try {
			await this.#callRead(requestId, entry, message);
		} finally {
			charge.close();
		}
	}
	/** The reverse call owns its decoding/service lifetime independently from the frame dispatch loop. */

	async #callRead(requestId: string, entry: Pending<Response>, message: Record<string, unknown>): Promise<void> {
		const contract = this.#options.protocol.call;
		if (contract === undefined || this.#options.call === undefined) {
			this.#invalidate(
				new WorkerProtocolError('Worker requested a reverse call that this parent does not provide.', message),
			);
			return;
		}
		if (typeof message.callId !== 'string') {
			this.#invalidate(new WorkerProtocolError('Worker reverse call is missing a call ID.', message));
			return;
		}
		const callId = message.callId;
		assertId(callId, 'Worker reverse call');
		const request = await codec.read(contract.request, message.request);
		this.#events.emit(Object.freeze({ type: 'call', id: requestId, callId }));
		try {
			const response = await this.#options.call(request, entry.ctx, requestId, callId);
			const validated = await codec.write(contract.response, response);
			// Cancellation can remove the parent request while the reverse service
			// is running. Do not send an answer back into work the caller abandoned.
			if (this.#pending.get(requestId) !== entry || entry.ctx.signal.aborted) return;
			this.#post(Object.freeze({ type: 'call-result', id: requestId, callId, response: validated }));
		} catch (error) {
			if (this.#pending.get(requestId) !== entry || entry.ctx.signal.aborted) return;
			this.#post(Object.freeze({ type: 'call-fault', id: requestId, callId, fault: serializeFault(error) }));
		}
	}

	/** Remove one pending request exactly once before invoking its terminal resolver. */
	#settle(requestId: string, settleEntry: (entry: Pending<Response>) => void): void {
		const entry = this.#pending.get(requestId);
		if (entry === undefined) return;
		this.#pending.delete(requestId);
		entry.releaseBytes();
		entry.unlink();
		if (entry.timer !== undefined) clearTimeout(entry.timer);
		settleEntry(entry);
	}

	/** Reject pause/resume calls that do not identify currently owned work. */
	#assert(requestId: string, operation: 'pause' | 'resume'): void {
		assertId(requestId, 'Worker request');
		if (this.#state !== 'active') throw new WorkerStoppedError();
		if (!this.#pending.has(requestId)) {
			throw new TypeError(`Cannot ${operation} unknown Worker request ${JSON.stringify(requestId)}.`);
		}
	}

	/** Invalidate the complete Worker channel when correlation or framing can no longer be trusted. */
	#invalidate(reason: unknown): void {
		if (this.#state === 'stopped') return;
		this.#state = 'stopping';
		if (this.#stopPromise === undefined) {
			const completion = Promise.withResolvers<void>();
			this.#stopPromise = completion.promise;
			void this.#finish(reason, true).then(completion.resolve, completion.reject);
		}
		this.#events.emit(Object.freeze({ type: 'fault', reason }));
		void this.#stopPromise.catch(() => {});
	}

	/** Await native termination before releasing any unfinished request or pooled host. */
	#finish(reason: unknown, forced: boolean): Promise<void> {
		if (this.#finishPromise !== undefined) return this.#finishPromise;
		const completion = Promise.withResolvers<void>();
		this.#finishPromise = completion.promise;
		void this.#retire(reason, forced).then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/** Detach correlation once the runtime confirms that the owned thread has stopped. */
	async #retire(reason: unknown, forced: boolean): Promise<void> {
		this.#session.close(new WorkerStoppedError(reason));
		if (this.#state === 'stopped') return;
		this.#state = 'stopping';
		for (const admission of this.#admitting.values()) admission.abort(new WorkerStoppedError(reason));
		let failureReason = reason;
		let terminationFailed = false;
		try {
			await this.#raw.terminate();
		} catch (error) {
			terminationFailed = true;
			failureReason = new AggregateError([reason, error], 'Worker termination failed.');
		}
		this.#state = 'stopped';
		this.#ctx.signal.removeEventListener('abort', this.#abort);
		this.#raw.removeEventListener('message', this.#message);
		this.#raw.removeEventListener('error', this.#error);
		this.#raw.removeEventListener('messageerror', this.#messageError);
		for (const [requestId, entry] of this.#pending) {
			this.#pending.delete(requestId);
			entry.releaseBytes();
			entry.unlink();
			if (entry.timer !== undefined) clearTimeout(entry.timer);
			entry.reject(new WorkerStoppedError(failureReason));
		}
		this.#events.emit(Object.freeze({ type: 'stopped', forced }));
		this.#events[Symbol.dispose]();
		this.#resolveStopped?.();
		this.#resolveStopped = undefined;
		this.#termination.resolve(
			Object.freeze({
				status: terminationFailed ? 'failed' as const : 'stopped' as const,
				forced,
				reason: failureReason,
			}),
		);
	}
}

/**
 * Open one owned Worker with correlated, validated, abort-aware requests.
 *
 * The handle can observe non-terminal notices and answer Worker-to-parent calls
 * without settling the owning request. `pause()` and `resume()` only control the
 * Worker's next cooperative checkpoint. `stop()` first requests cooperative
 * shutdown and then terminates the Worker when the acknowledgement exceeds the
 * configured grace period.
 */
export function open<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	ctx: Context,
	options: WorkerOpenOptions<Request, Response, Notice, CallRequest, CallResponse>,
): WorkerHandle<Request, Response> {
	return new Handle(ctx, options).handle;
}

/** Discover the standard constructor only when opening a Worker without an explicit host factory. */
function createWorker(module: URL, options: WorkerFactoryOptions): RawWorker {
	const Constructor = (globalThis as typeof globalThis & {
		readonly Worker?: new (module: URL, options: WorkerFactoryOptions) => RawWorker;
	}).Worker;
	if (typeof Constructor !== 'function') {
		throw new TypeError('This runtime requires an explicit Worker factory or its Runtime Worker adapter.');
	}
	return new Constructor(module, options);
}

/** Reject malformed expected failures before they enter the parent request's terminal state. */
function assertEncodedFailure(value: unknown): EncodedFailure {
	if (!failure.isEncoded(value)) throw new WorkerProtocolError('Worker failure envelope is invalid.', value);
	return Object.freeze({ id: value.id, data: value.data, message: value.message });
}

export type * from './types.ts';

export { WorkerFailureError, WorkerFaultError, WorkerProtocolError, WorkerStoppedError } from './errors.ts';
