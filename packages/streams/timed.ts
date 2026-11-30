import { estimateSize, type NormalizedLimits, normalizeLimits, throwIfAborted } from './limits.ts';
import { observed, StreamLimitError } from './mod.ts';
import type { BatchOptions } from './types.ts';

/** Group source values into bounded immutable batches without materializing the full source. */
export async function* batch<Value>(
	source: Iterable<Value> | AsyncIterable<Value>,
	options: BatchOptions<Value>,
): AsyncIterableIterator<readonly Value[]> {
	throwIfAborted(options.signal);
	const limits = normalizeLimits(options, true);
	if (options.maximumDelay !== undefined) {
		if (!Number.isFinite(options.maximumDelay) || options.maximumDelay <= 0 || options.clock === undefined) {
			throw new TypeError('Timed batching requires positive finite maximumDelay and a cancellable clock.');
		}
		yield* timedBatch(source, options, limits);
		return;
	}
	let values: Value[] = [];
	let bytes = 0;
	for await (const value of observed(source, options)) {
		throwIfAborted(options.signal);
		const size = estimateSize(value, limits);
		if (limits.maximumBytes !== undefined && size > limits.maximumBytes) {
			throw new StreamLimitError('bytes', limits.maximumBytes, size);
		}
		const reachesItemLimit = limits.maximumItems !== undefined && values.length >= limits.maximumItems;
		const reachesByteLimit = limits.maximumBytes !== undefined && values.length > 0 &&
			bytes + size > limits.maximumBytes;
		if (reachesItemLimit || reachesByteLimit) {
			yield Object.freeze(values);
			values = [];
			bytes = 0;
			throwIfAborted(options.signal);
		}
		values.push(value);
		bytes += size;
	}
	throwIfAborted(options.signal);
	if (values.length > 0) yield Object.freeze(values);
}

/**
 * Retain one pending read across deadline flushes. Consumer suspension starts no
 * additional reads. Cancellation observes late producer rejection and requests
 * owned cleanup without claiming that an uncooperative producer has stopped.
 */
export async function* timedBatch<Value>(
	source: Iterable<Value> | AsyncIterable<Value>,
	options: BatchOptions<Value>,
	limits: NormalizedLimits<Value>,
): AsyncIterableIterator<readonly Value[]> {
	const lifetime = new AbortController();
	const signal = options.signal === undefined ? lifetime.signal : AbortSignal.any([options.signal, lifetime.signal]);
	const iterator = observed(source, { signal, onCleanup: options.onCleanup });
	let pending: Promise<IteratorResult<Value>> | undefined;
	let timer: AbortController | undefined;
	let deadline: Promise<{ readonly kind: 'deadline' }> | undefined;
	let values: Value[] = [];
	let bytes = 0;
	/** Abort removes the clock's owned timer; its rejection is already observed by each race. */
	const stopTimer = (): void => {
		timer?.abort();
		timer = undefined;
		deadline = undefined;
	};
	try {
		while (true) {
			throwIfAborted(signal);
			pending ??= iterator.next();
			const read = pending.then((next) => ({ kind: 'read' as const, next }));
			const result = deadline === undefined ? await read : await Promise.race([read, deadline]);
			throwIfAborted(signal);
			// Keep pending after a deadline flush: starting another read would overlap producer work.
			if (result.kind === 'deadline') {
				stopTimer();
				yield Object.freeze(values);
				values = [];
				bytes = 0;
				continue;
			}
			pending = undefined;
			if (result.next.done) break;
			const value = result.next.value;
			const size = estimateSize(value, limits);
			if (limits.maximumBytes !== undefined && size > limits.maximumBytes) {
				throw new StreamLimitError('bytes', limits.maximumBytes, size);
			}
			if (limits.maximumBytes !== undefined && values.length > 0 && bytes + size > limits.maximumBytes) {
				stopTimer();
				yield Object.freeze(values);
				values = [];
				bytes = 0;
				throwIfAborted(signal);
			}
			values.push(value);
			bytes += size;
			if (limits.maximumItems !== undefined && values.length >= limits.maximumItems) {
				stopTimer();
				yield Object.freeze(values);
				values = [];
				bytes = 0;
			} else if (deadline === undefined) {
				timer = new AbortController();
				deadline = options.clock!.sleep(options.maximumDelay!, AbortSignal.any([signal, timer.signal])).then(() => ({
					kind: 'deadline' as const,
				}));
				void deadline.catch(() => {});
			}
		}
		stopTimer();
		if (values.length > 0) yield Object.freeze(values);
	} finally {
		stopTimer();
		lifetime.abort();
		void pending?.catch(() => {});
		void iterator.return?.(undefined).catch(() => {});
	}
}
