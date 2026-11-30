import { abortReason, throwIfAborted, toAsyncIterator } from './limits.ts';
import type { CleanupOutcome } from './reader.ts';
import type { LimitOptions } from './types.ts';

/**
 * Observe arbitrary iterator reads under cancellation without claiming to stop a
 * producer-owned Promise. Early exit requests return() once; onCleanup retains
 * its eventual outcome when the producer cannot finish promptly.
 */
export async function* observed<Value>(
	source: Iterable<Value> | AsyncIterable<Value>,
	options: Pick<LimitOptions<Value>, 'signal' | 'onCleanup'>,
): AsyncIterableIterator<Value> {
	throwIfAborted(options.signal);
	const iterator = toAsyncIterator(source);
	let complete = false;
	let resolveCleanup!: (outcome: CleanupOutcome) => void;
	const cleanup = new Promise<CleanupOutcome>((resolve) => {
		resolveCleanup = resolve;
	});
	try {
		options.onCleanup?.(cleanup);
		while (true) {
			throwIfAborted(options.signal);
			const next = await observe(iterator.next(), options.signal);
			throwIfAborted(options.signal);
			if (next.done) {
				complete = true;
				return;
			}
			yield next.value;
		}
	} finally {
		if (complete || iterator.return === undefined) {
			resolveCleanup(Object.freeze({ status: complete ? 'completed' : 'released' }));
		} else {
			try {
				void Promise.resolve(iterator.return()).then(
					() => resolveCleanup(Object.freeze({ status: 'released' })),
					(error: unknown) => resolveCleanup(Object.freeze({ status: 'failed', error })),
				);
			} catch (error) {
				resolveCleanup(Object.freeze({ status: 'failed', error }));
			}
		}
	}
}

/** Consume late rejection while removing the observer's abort listener after either outcome. */
export function observe<Value>(value: PromiseLike<Value>, signal?: AbortSignal): Promise<Value> {
	if (signal === undefined) return Promise.resolve(value);
	return new Promise<Value>((resolve, reject) => {
		const abort = (): void => {
			signal.removeEventListener('abort', abort);
			reject(abortReason(signal));
		};
		signal.addEventListener('abort', abort, { once: true });
		Promise.resolve(value).then((value) => {
			signal.removeEventListener('abort', abort);
			resolve(value);
		}, (error: unknown) => {
			signal.removeEventListener('abort', abort);
			reject(error);
		});
		if (signal.aborted) abort();
	});
}
