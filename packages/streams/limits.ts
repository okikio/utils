import type { LimitOptions } from './types.ts';

/** Normalize an AbortSignal into the reason propagated by stream operations. */
export function abortReason(signal: AbortSignal): unknown {
	return signal.reason;
}

/**
 * Preserve an existing async iterator, or adapt a synchronous iterator whose values may be Promises.
 * Only each yielded value is awaited; iteration remains pull-based and creates no background queue.
 */
export function toAsyncIterator<Value>(
	source: Iterable<Value | PromiseLike<Value>> | AsyncIterable<Value>,
): AsyncIterator<Value> {
	if (Symbol.asyncIterator in Object(source)) return (source as AsyncIterable<Value>)[Symbol.asyncIterator]();
	const iterator = (source as Iterable<Value | PromiseLike<Value>>)[Symbol.iterator]();
	return {
		/** Await a yielded Promise like native for-await, without awaiting the iterator's completion value. */
		async next() {
			const result = iterator.next();
			return result.done ? { done: true, value: undefined } : { done: false, value: await result.value };
		},
		/** Request source cleanup once the consumer stops and await its returned value. */
		async return(value?: unknown) {
			const result = iterator.return?.(value as never) ?? { done: true, value: value as never };
			return { done: true, value: await result.value };
		},
	};
}

/** Stream limits after validation: item count, byte count, and the size function that measures one item. */
export interface NormalizedLimits<Value> {
	/** The largest number of items to accept. */
	readonly maximumItems?: number;
	/** The largest number of bytes to accept, as `size` measures them. */
	readonly maximumBytes?: number;
	/** Measure the bytes of one item. */
	readonly size?: (value: Value) => number;
}

/**
 * Validate count/byte policy before acquiring the source. A batch requires at least one bound;
 * collect permits no bound because its caller may already own a known finite input.
 * Byte limits require an explicit estimator rather than guessing an object's heap size.
 */
export function normalizeLimits<Value>(options: LimitOptions<Value>, required: boolean): NormalizedLimits<Value> {
	const maximumItems = options.maximumItems === undefined
		? undefined
		: positiveInteger(options.maximumItems, 'maximumItems');
	const maximumBytes = options.maximumBytes === undefined
		? undefined
		: positiveInteger(options.maximumBytes, 'maximumBytes');
	if (required && maximumItems === undefined && maximumBytes === undefined) {
		throw new TypeError('Batching requires maximumItems or maximumBytes.');
	}
	if (maximumBytes !== undefined && options.size === undefined) {
		throw new TypeError('A size estimator is required when maximumBytes is configured.');
	}
	return Object.freeze({
		...(maximumItems === undefined ? {} : { maximumItems }),
		...(maximumBytes === undefined ? {} : { maximumBytes }),
		...(options.size === undefined ? {} : { size: options.size }),
	});
}

/** Call the caller's byte estimator only for byte-bounded work and reject invalid accounting. */
export function estimateSize<Value>(value: Value, limits: NormalizedLimits<Value>): number {
	if (limits.maximumBytes === undefined) return 0;
	const size = limits.size!(value);
	if (!Number.isSafeInteger(size) || size < 0) {
		throw new TypeError('Stream size estimates must be non-negative safe integers.');
	}
	return size;
}

/** Reject fractional, zero or unsafe capacities before counters or buffers depend on them. */
export function positiveInteger(value: number, name: string): number {
	if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name} must be a positive safe integer.`);
	return value;
}

/** Propagate the caller's exact abort reason instead of converting cancellation into EOF. */
export function throwIfAborted(signal?: AbortSignal): void {
	if (!signal?.aborted) return;
	throw signal.reason;
}
