import { charge, limits, observations, retire } from './port.ts';
import type { Context } from '@okikio/context';
import * as context from '@okikio/context';
import { StreamProtocolError } from './mod.ts';
import type { LimitsType, OutcomeType, Port, Producer, Source } from './types.ts';
import { FrameSchema, type FrameType, header } from './wire.ts';

/**
 * Serve a lazy byte producer on an explicitly owned dedicated port. A cooperative
 * child Context and the source iterator are joined before the terminal frame.
 * One pending next() is retained; cancellation does not pretend to preempt a
 * hung producer. In that case closed/stop remain pending and the receiver can
 * report unconfirmed and let its Worker owner terminate the host.
 */
export function serve(ctx: Context, port: Port, source: Source, options: LimitsType): Producer {
	context.check(ctx);
	let policy = limits(options);
	const owner = context.child(ctx);
	const observed = observations();
	const terminal = Promise.withResolvers<OutcomeType>();
	let id: string | undefined;
	/** Sent frame count is also the next accepted receive-credit sequence. */
	let chunks = 0;
	/** Sent payload bytes, checked by subtraction before incrementing. */
	let bytes = 0;
	/** Busy includes a queued credit and the outstanding next(); duplicate credit never queues another read. */
	let busy = false, ending = false;
	let status: 'complete' | 'cancelled' | 'fault' = 'complete';
	let reason: unknown;
	/** The loop has one wake continuation; no control-frame queue can grow behind a slow producer. */
	let wake: (() => void) | undefined;
	const stop = (cause?: unknown): Promise<OutcomeType> => {
		if (!ending) {
			ending = true;
			status = 'cancelled';
			reason = cause;
			context.cancel(owner, cause);
			wake?.();
		}
		return terminal.promise;
	};
	const fail = (cause: unknown): void => {
		if (ending) return;
		ending = true;
		status = 'fault';
		reason = cause;
		context.cancel(owner, cause);
		wake?.();
	};
	const abort = (): void => {
		void stop(owner.signal.reason);
	};
	const messageerror: (event: Event) => void = () => fail(new StreamProtocolError('Message could not be decoded.'));
	const message: (event: Event) => void = (event) => {
		if (ending) return;
		try {
			const frame: FrameType = FrameSchema.parse((event as Event & { readonly data: unknown }).data);
			if (frame.kind === 'open' && id === undefined) {
				id = frame.id;
				policy = limits({
					maximumChunkBytes: Math.min(policy.maximumChunkBytes, frame.maximumChunkBytes),
					maximumChunks: Math.min(policy.maximumChunks, frame.maximumChunks),
					maximumBytes: Math.min(policy.maximumBytes, frame.maximumBytes),
				});
				port.postMessage({ ...header(id), kind: 'ready', ...policy });
				observed.emit('ready', chunks, bytes);
			} else if (frame.id !== id) throw new StreamProtocolError('Stream identity mismatch.');
			else if (frame.kind === 'cancel') void stop();
			else if (frame.kind === 'pull' && frame.sequence === chunks && !busy) {
				busy = true;
				wake?.();
			} else throw new StreamProtocolError('Unexpected stream frame or duplicate credit.');
		} catch (error) {
			fail(error);
		}
	};
	const run = async (): Promise<void> => {
		let iterator: AsyncIterator<Uint8Array> | undefined;
		try {
			while (!ending) {
				if (!busy) {
					await new Promise<void>((resolve) => {
						wake = resolve;
						if (busy || ending) resolve();
					});
				}
				wake = undefined;
				if (ending) break;
				iterator ??= source(owner)[Symbol.asyncIterator]();
				if (ending) break;
				const next = await iterator.next();
				if (ending) break;
				if (next.done) {
					ending = true;
					break;
				}
				charge(next.value, chunks, bytes, policy);
				// Never transfer a caller's backing store. Copy exactly the payload, then transfer our owned copy.
				const copy = new Uint8Array(next.value);
				port.postMessage({ ...header(id!), kind: 'chunk', sequence: chunks, bytes: copy }, [copy.buffer]);
				chunks++;
				bytes += next.value.byteLength;
				busy = false;
				observed.emit('chunk', chunks, bytes);
			}
		} catch (error) {
			// A cooperative next() rejection after cancellation is not a new producer fault.
			if (!ending) {
				status = 'fault';
				reason = error;
				ending = true;
			}
		} finally {
			// Primary failure and later cleanup failure both survive in the producer's local receipt.
			try {
				await iterator?.return?.();
			} catch (error) {
				reason = status === 'fault'
					? new AggregateError([reason, error], 'Stream work and iterator cleanup failed.')
					: error;
				status = 'fault';
			}
			try {
				await owner[Symbol.asyncDispose]();
			} catch (error) {
				reason = status === 'fault'
					? new AggregateError([reason, error], 'Stream work and Context cleanup failed.')
					: error;
				status = 'fault';
			}
			owner.signal.removeEventListener('abort', abort);

			try {
				if (id !== undefined) port.postMessage({ ...header(id), kind: 'end', sequence: chunks, status });
			} catch (error) {
				status = 'fault';
				reason = error;
			}
			const cleanup = retire(port, message, messageerror);
			if (cleanup.length > 0) {
				reason = new AggregateError(
					status === 'fault' ? [reason, ...cleanup] : cleanup,
					'Producer port retirement failed.',
				);
				status = 'fault';
			}
			observed.emit(status, chunks, bytes);
			observed.bus.close();
			terminal.resolve(Object.freeze({ status, chunks, bytes, reason }));
		}
	};
	try {
		port.addEventListener('message', message);
		port.addEventListener('messageerror', messageerror);
		owner.signal.addEventListener('abort', abort, { once: true });
		port.start();
		if (owner.signal.aborted) abort();
	} catch (error) {
		fail(error);
	}
	void run();
	return Object.freeze({
		closed: terminal.promise,
		target: observed.target,
		events: observed.bus.events,
		stop,
		async [Symbol.asyncDispose]() {
			await stop();
		},
	});
}
