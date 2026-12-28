/**
 * The child side of a process channel: `serve()` answers requests, notices and reverse calls inside the child process.
 *
 * @module
 */
import * as codec from '@okikio/schema/codec';
import * as protocolCore from '../../protocol.ts';
import { maximum, Session } from '../../session.ts';
import { Budget } from '../../budget.ts';
import { resume, wait } from '../../protocol.ts';
import * as contextCore from '@okikio/context';
import type { ProcessRequestControl, ProcessServeOptions, ProcessServer } from './types.ts';
import { ChannelClosedError, ChannelFaultError, ChannelProtocolError } from './errors.ts';
import { frames, writeFrame } from './frame.ts';
import { assertId, fault, isRecord, limit } from './values.ts';
/** Child-side reverse call waiting for one parent response. */
interface PendingCall<Response> {
	/** Resolve one child-to-parent reverse call with the validated parent response. */
	readonly resolve: (value: Response) => void;
	/** Reject the reverse call when the parent reports a fault or the channel closes. */
	readonly reject: (reason: unknown) => void;
}
/** Cooperative pause state for one child-side request. */
type PauseState = protocolCore.Pause;
/** Child-side state for one request and every reverse call it owns. */
interface Active<Response> {
	/** Incoming payload remains charged through child cleanup and terminal write. */
	readonly releaseBytes: () => void;
	/** Owned child request context restored from the parent snapshot. */
	readonly ctx: contextCore.Owned;
	/** Cooperative pause state shared by every checkpoint in this request. */
	readonly pause: PauseState;
	/** Reverse calls awaiting matching parent call-result frames. */
	readonly calls: Map<string, PendingCall<Response>>;
	/** Request-handler settlement used to keep protocol shutdown from abandoning live work. */
	readonly settled: Promise<void>;
}
/** Child-side owner for restored request contexts and framed reverse-call correlation. */
class Server<Request, Response, Notice, CallRequest, CallResponse> {
	/** Exact borrowed stream pair owns one compatibility handshake. */
	readonly #session: Session;
	/** Logical request and queued frame costs; native pipe buffers are outside this accounting. */
	readonly #budget: Budget;
	/** Validating admissions and remotely owned requests share this count budget. */
	readonly #maximumRequests: number;
	readonly #options: ProcessServeOptions<Request, Response, Notice, CallRequest, CallResponse>;
	readonly #maximumFrameBytes: number;
	readonly #writer: WritableStreamDefaultWriter<Uint8Array>;
	/** Owns request contexts and reverse-call correlation until each request settles. */
	readonly #active = new Map<string, Active<CallResponse>>();
	/** Recently settled request IDs tolerate specific late control frames; close clears their timers. */
	readonly #ended = new Map<string, ReturnType<typeof setTimeout>>();
	readonly #receiveController = new AbortController();
	readonly #createCallId: () => string;
	#state: 'open' | 'closing' | 'closed' = 'open';
	#closePromise: Promise<void> | undefined;
	/** Frame boundaries depend on sequential writes; individual send failures still reject the sender. */
	#writeQueue = Promise.resolve();
	#resolveClosed: (() => void) | undefined;
	#rejectClosed: ((error: unknown) => void) | undefined;
	readonly #closed: Promise<void>;
	readonly #loop: Promise<void>;
	readonly server: ProcessServer;

	constructor(options: ProcessServeOptions<Request, Response, Notice, CallRequest, CallResponse>) {
		this.#options = options;
		this.#session = new Session(options.protocol.compatibility);
		this.#budget = new Budget(options.budget);
		this.#maximumRequests = maximum(options.maximumRequests);
		this.#maximumFrameBytes = limit(options.maximumFrameBytes);
		this.#writer = options.output.getWriter();
		this.#createCallId = options.callId ?? (() => crypto.randomUUID());
		this.#closed = new Promise<void>((resolve, reject) => {
			this.#resolveClosed = resolve;
			this.#rejectClosed = reject;
		});
		void this.#closed.catch(() => {});
		this.#loop = this.#listen();
		void this.#loop.catch(() => {});
		this.server = Object.freeze({
			closed: this.#closed,
			close: (reason?: unknown) => this.#closeServer(reason),
			[Symbol.asyncDispose]: async () => await this.#closeServer('Process channel server was disposed.'),
		});
	}

	/** Memoize locally initiated server shutdown while preserving remote acknowledgement semantics. */
	#closeServer(reason?: unknown): Promise<void> {
		return this.#close(reason, false);
	}

	/** Consume parent frames until close or one integrity failure ends the server. */
	async #listen(): Promise<void> {
		try {
			for await (
				const message of frames(this.#options.input, this.#maximumFrameBytes, this.#receiveController.signal)
			) {
				await this.#receive(message);
				// Protocol closure is independent from stdin lifetime. Stop after the
				// close handshake instead of waiting for process shutdown.
				if (this.#state === 'closed') return;
			}
			if (this.#state === 'open') await this.#close(new ChannelClosedError('Parent input closed.'), false);
		} catch (error) {
			try {
				await this.#send({ type: 'fault', fault: fault(error) });
			} catch { /* parent may already be gone */ }
			await this.#close(error, false);
		}
	}

	/** Route one parent frame to request, cancellation, pause, reverse-call, or close state. */
	async #receive(message: unknown): Promise<void> {
		if (!isRecord(message) || typeof message.type !== 'string') {
			throw new ChannelProtocolError('Parent sent a non-envelope frame.', message);
		}
		if (message.type === 'hello') {
			this.#session.receive(message.protocol);
			await this.#send({ type: 'hello', protocol: this.#session.offer });
			return;
		}
		if (message.type === 'request') {
			this.#session.check();
			if (this.#active.size >= this.#maximumRequests) throw new RangeError('Process server exceeds maximumRequests.');
			if (this.#state !== 'open') {
				await this.#send({
					type: 'fault',
					...(typeof message.id === 'string' ? { id: message.id } : {}),
					fault: fault(new ChannelClosedError()),
				});
				return;
			}
			this.#startRequest(message);
			return;
		}
		if (message.type === 'close') {
			await this.#close(message.reason, true);
			return;
		}
		if (typeof message.id !== 'string') {
			throw new ChannelProtocolError(`${message.type} frame is missing a request ID.`, message);
		}
		const id = message.id;
		const request = this.#active.get(id);
		if (
			request === undefined && this.#ended.has(id) &&
			(['call-result', 'call-fault', 'cancel', 'pause', 'resume'].includes(message.type))
		) return;
		if (request === undefined) {
			throw new ChannelProtocolError(`Parent used unknown request ID ${JSON.stringify(id)}.`, message);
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
			await this.#settleCall(id, request, message);
			return;
		}
		throw new ChannelProtocolError(`Unsupported parent frame type ${JSON.stringify(message.type)}.`, message);
	}

	/** Reserve one request lifetime before asynchronous validation, keeping controls readable. */
	#startRequest(message: Record<string, unknown>): void {
		if (typeof message.id !== 'string') throw new ChannelProtocolError('Request frame is missing an ID.', message);
		const id = message.id;
		assertId(id, 'Process channel request');
		if (this.#active.has(id)) {
			throw new ChannelProtocolError(`Request ${JSON.stringify(id)} is already active.`, message);
		}
		this.#forgetEnded(id);
		if (!contextCore.isSnapshot(message.context)) {
			throw new ChannelProtocolError('Request context snapshot is invalid.', message.context);
		}
		const charge = this.#budget.hold(message);
		let ctx: contextCore.Owned;
		try {
			ctx = contextCore.restore(message.context);
		} catch (error) {
			charge.close();
			throw error;
		}
		const pause: PauseState = { paused: false, waiters: new Set() };
		const calls = new Map<string, PendingCall<CallResponse>>();
		const settled = Promise.resolve().then(() => this.#runRequest(id, message.request, ctx, pause, calls));
		this.#active.set(id, { ctx, pause, calls, settled, releaseBytes: charge.close });
		void settled.catch((reason) => this.#closeServer(reason));
		// Request work stays owned by `active` but is not awaited here. The frame
		// reader must remain available for cancel, pause, and reverse-call results.
	}

	/** Execute one child request while optional notices and reverse calls remain non-terminal. */
	async #runRequest(
		id: string,
		input: unknown,
		ctx: contextCore.Owned,
		pause: PauseState,
		calls: Map<string, PendingCall<CallResponse>>,
	): Promise<void> {
		const askParent = async (callRequest: CallRequest) => {
			const contract = this.#options.protocol.call;
			if (contract === undefined) {
				throw new ChannelProtocolError(
					'This process protocol does not declare reverse calls.',
				);
			}
			contextCore.check(ctx);
			const value = await codec.write(contract.request, callRequest);
			contextCore.check(ctx);
			const callId = this.#createCallId();
			assertId(callId, 'Process channel reverse call');
			if (calls.has(callId)) {
				throw new ChannelProtocolError(
					`Reverse call ${JSON.stringify(callId)} is already active.`,
				);
			}
			let abort!: () => void;
			const result = new Promise<CallResponse>((resolve, reject) => {
				calls.set(callId, { resolve, reject });
				abort = () => reject(new contextCore.ContextCancelledError(ctx.signal.reason));
				ctx.signal.addEventListener('abort', abort, { once: true });
			});
			try {
				// Observe write failure immediately while request cancellation can settle the reverse call.
				void this.#send({ type: 'call', id, callId, request: value }).catch((reason) =>
					calls.get(callId)?.reject(reason)
				);
				if (ctx.signal.aborted) abort();
				return await result;
			} finally {
				ctx.signal.removeEventListener('abort', abort);
				calls.delete(callId);
			}
		};
		const control = Object.freeze(
			{
				checkpoint: async () => {
					contextCore.check(ctx);
					if (pause.paused) await wait(ctx, pause);
					contextCore.check(ctx);
				},
				notify: async (notice: Notice) => {
					if (this.#options.protocol.notice === undefined) {
						throw new ChannelProtocolError(
							'This process protocol does not declare notices.',
						);
					}
					contextCore.check(ctx);
					const value = await codec.write(this.#options.protocol.notice, notice);
					contextCore.check(ctx);
					await this.#send({ type: 'notice', id, notice: value });
				},
				request: askParent,
				call: askParent,
				askParent: askParent,
			} satisfies ProcessRequestControl<Notice, CallRequest, CallResponse>,
		);

		const completed = await protocolCore.settle(ctx, async () => {
			const request = await codec.read(this.#options.protocol.request, input);
			contextCore.check(ctx);
			const response = await this.#options.run(request, ctx, control);
			contextCore.check(ctx);
			return await codec.write(this.#options.protocol.response, response);
		}, () => {
			resume(pause);
			for (const entry of calls.values()) {
				entry.reject(new ChannelClosedError('Request ended before reverse-call completion.'));
			}
			calls.clear();
		}, this.#options.protocol.failure);
		this.#active.get(id)?.releaseBytes();
		this.#active.delete(id);
		this.#rememberEnded(id);
		await this.#send(
			completed.type === 'result' ? { type: 'result', id, response: completed.value } : { ...completed, id },
		);
	}

	/** Settle one reverse call only while both request and call identities remain current. */
	async #settleCall(id: string, request: Active<CallResponse>, message: Record<string, unknown>): Promise<void> {
		if (typeof message.callId !== 'string') {
			throw new ChannelProtocolError('Reverse-call result is missing a call ID.', message);
		}
		const callId = message.callId;
		const entry = request.calls.get(callId);
		if (entry === undefined) {
			throw new ChannelProtocolError(
				`Unknown reverse call ${JSON.stringify(callId)} for request ${JSON.stringify(id)}.`,
				message,
			);
		}
		request.calls.delete(callId);
		if (message.type === 'call-fault') {
			entry.reject(new ChannelFaultError(message.fault));
			return;
		}
		const contract = this.#options.protocol.call;
		if (contract === undefined) {
			throw new ChannelProtocolError('Parent returned a reverse-call result for a protocol without calls.', message);
		}
		entry.resolve(await codec.read(contract.response, message.response));
	}

	/** Serialize child frames through one writer to preserve newline framing. */
	#send(frame: unknown): Promise<void> {
		const isRequest = isRecord(frame) && frame.type === 'request';
		const charge = isRequest ? undefined : this.#budget.hold(frame);
		try {
			return this.#write(frame).finally(() => charge?.close());
		} catch (error) {
			charge?.close();
			throw error;
		}
	}
	/** Serialize admitted bytes through the native writer; backpressure owns queue release. */
	#write(frame: unknown): Promise<void> {
		const next = this.#writeQueue.then(() => writeFrame(this.#writer, frame, this.#maximumFrameBytes));
		this.#writeQueue = next.catch(() => {});
		return next;
	}

	/** Cancel active request ownership, optionally acknowledge peer close, and release stream locks. */
	#close(reason: unknown, acknowledge: boolean): Promise<void> {
		if (this.#closePromise) return this.#closePromise;
		const completion = Promise.withResolvers<void>();
		this.#closePromise = completion.promise;
		void this.#finishClose(reason, acknowledge).then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/** One shutdown receipt joins owned host cleanup before the peer may retire the process. */
	async #finishClose(reason: unknown, acknowledge: boolean): Promise<void> {
		if (this.#state === 'closed') return;
		this.#state = 'closing';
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
		if (acknowledge && !failed) {
			try {
				await this.#send({ type: 'closed' });
			} catch { /* parent already disconnected */ }
		}
		this.#state = 'closed';
		if (!this.#receiveController.signal.aborted) this.#receiveController.abort(reason);
		for (const id of this.#ended.keys()) this.#forgetEnded(id);
		try {
			this.#writer.releaseLock();
		} catch { /* writer may already be released */ }
		if (failed) this.#rejectClosed?.(failure);
		else this.#resolveClosed?.();
		this.#resolveClosed = undefined;
		this.#rejectClosed = undefined;
		if (failed) throw failure;
		void this.#loop;
	}

	/** Bound late reverse-call response races after one request has already settled. */
	#rememberEnded(id: string): void {
		this.#forgetEnded(id);
		this.#ended.set(id, setTimeout(() => this.#forgetEnded(id), 60_000));
	}

	/** Remove one ended request ID and its retention timer. */
	#forgetEnded(id: string): void {
		const timer = this.#ended.get(id);
		if (timer !== undefined) clearTimeout(timer);
		this.#ended.delete(id);
	}
}
/**
 * Serve one framed protocol over child-process stdin/stdout streams.
 *
 * The server owns only request contexts and stream locks. The executable that
 * calls this function remains responsible for its process lifetime and exit
 * code. `close()` cancels active requests, rejects pending reverse calls, sends
 * the close acknowledgement, and releases stream locks.
 */
export function serve<Request, Response, Notice = never, CallRequest = never, CallResponse = never>(
	options: ProcessServeOptions<Request, Response, Notice, CallRequest, CallResponse>,
): ProcessServer {
	return new Server(options).server;
}
