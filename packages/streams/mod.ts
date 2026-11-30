/**
 * Read asynchronous data a piece at a time instead of collecting the complete source. For example, split
 * incoming bytes into lines or group records into bounded batches for a database write.
 *
 * Item, byte, and line limits bound the adapter's retained state. They cannot bound an array that the
 * consumer keeps growing. Use collect() only when a finite in-memory result is intended.
 *
 * Pass cancellation to source I/O as well as to the adapter. Early return releases owned readers promptly,
 * although source cleanup may finish later. Object byte estimates come from the caller; line framing
 * counts original encoded bytes.
 *
 * @example
 * ```ts
 * import * as streams from '@okikio/streams';
 * const batches = streams.batch(['a', 'b', 'c'], { maximumItems: 2 });
 * console.log(JSON.stringify(await Array.fromAsync(batches)));
 * const bytes = new Response(`first
 * second
 * `).body!;
 * console.log(JSON.stringify(await Array.fromAsync(streams.lines(bytes, { maximumLineBytes: 64 }))));
 * ```
 *
 * @module
 */
import type { IterableOptions, LimitOptions } from './types.ts';
import * as readers from './reader.ts';
import { observed } from './observe.ts';
import { estimateSize, normalizeLimits, throwIfAborted, toAsyncIterator } from './limits.ts';

/** Materialization or batching exceeded an explicit item or byte limit. */
export class StreamLimitError extends Error {
	/** Whether the caller-configured limit was based on item count or estimated bytes. */
	readonly limit: 'items' | 'bytes';
	/** The configured maximum that the caller declared as part of the contract. */
	readonly maximum: number;
	/** The observed count or byte estimate that crossed the configured maximum. */
	readonly actual: number;

	/** Create one typed limit failure that reports both the configured maximum and the observed amount. */
	constructor(limit: 'items' | 'bytes', maximum: number, actual: number) {
		super(`Stream ${limit} limit ${maximum} was exceeded by ${actual}.`);
		this.name = 'StreamLimitError';
		this.limit = limit;
		this.maximum = maximum;
		this.actual = actual;
	}
}

/** Convert an iterable into a Web ReadableStream while retaining source cancellation. */
export function readable<Value>(
	source: Iterable<Value | PromiseLike<Value>> | AsyncIterable<Value>,
): ReadableStream<Value> {
	const iterator = toAsyncIterator(source);
	return new ReadableStream<Value>({
		/** Request one iterator value when the Web Stream has capacity; the stream owns subsequent demand. */
		async pull(controller) {
			try {
				const next = await iterator.next();
				if (next.done) controller.close();
				else controller.enqueue(next.value);
			} catch (error) {
				controller.error(error);
			}
		},
		/** Forward cancellation to the source iterator and wait for its return hook. */
		async cancel(reason) {
			await iterator.return?.(reason);
		},
	});
}

/** Iterate a Web ReadableStream with explicit early-return cancellation policy. */
export async function* iterable<Value>(
	source: ReadableStream<Value>,
	options: IterableOptions = {},
): AsyncIterableIterator<Value> {
	const reader = readers.open(source, options);
	try {
		while (true) {
			const next = await reader.read();
			if (next.done) return;
			yield next.value;
		}
	} finally {
		void reader.close('ReadableStream iteration ended early.');
	}
}

/** Pipe iterable values into a Web WritableStream with native pressure and cancellation. */
export async function pipe<Value>(
	source: Iterable<Value | PromiseLike<Value>> | AsyncIterable<Value>,
	destination: WritableStream<Value>,
	options: StreamPipeOptions = {},
): Promise<void> {
	await readable(source).pipeTo(destination, options);
}

/** Materialize a finite iterable only within explicit optional item and byte limits. */
export async function collect<Value>(
	source: Iterable<Value> | AsyncIterable<Value>,
	options: LimitOptions<Value> = {},
): Promise<readonly Value[]> {
	throwIfAborted(options.signal);
	const limits = normalizeLimits(options, false);
	const values: Value[] = [];
	let bytes = 0;
	for await (const value of observed(source, options)) {
		throwIfAborted(options.signal);
		const nextItems = values.length + 1;
		if (limits.maximumItems !== undefined && nextItems > limits.maximumItems) {
			throw new StreamLimitError('items', limits.maximumItems, nextItems);
		}
		bytes += estimateSize(value, limits);
		if (limits.maximumBytes !== undefined && bytes > limits.maximumBytes) {
			throw new StreamLimitError('bytes', limits.maximumBytes, bytes);
		}
		values.push(value);
	}
	throwIfAborted(options.signal);
	return Object.freeze(values);
}

export type { BatchOptions, IterableOptions, LimitOptions, LineOptions } from './types.ts';

export { bytes } from './bytes.ts';

export { batch, timedBatch } from './timed.ts';

export { appendLinePart, decodeLine, lines, StreamLineLimitError } from './lines.ts';

export { observe, observed } from './observe.ts';
