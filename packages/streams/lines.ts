import { positiveInteger, throwIfAborted } from './limits.ts';
/** One UTF-8 line exceeded the caller-declared byte limit. */

import { StreamLimitError } from './mod.ts';
import * as readers from './reader.ts';
import type { LineOptions } from './types.ts';

/** Thrown when one line is longer than the `maximumLineBytes` limit. */
export class StreamLineLimitError extends RangeError {
	/** Maximum UTF-8 bytes accepted for one line. */
	readonly maximum: number;
	/** Line bytes observed when the limit was crossed. */
	readonly actual: number;

	/** Create this StreamLineLimitError from the explicit contract values supplied by its caller. */
	constructor(maximum: number, actual: number) {
		super(`Stream line byte limit ${maximum} was exceeded by ${actual}.`);
		this.name = 'StreamLineLimitError';
		this.maximum = maximum;
		this.actual = actual;
	}
}

/**
 * Decode a byte stream into UTF-8 lines while preserving stream cancellation.
 *
 * The line-feed separator is not returned. A carriage return immediately
 * before the separator is removed. The final unterminated line is returned.
 * Early exit requests cancellation and releases the reader without waiting for
 * unbounded source cleanup. The source owner remains responsible for that cleanup.
 */
export async function* lines(
	source: ReadableStream<Uint8Array>,
	options: LineOptions = {},
): AsyncIterableIterator<string> {
	const maximum = options.maximumLineBytes === undefined
		? undefined
		: positiveInteger(options.maximumLineBytes, 'maximumLineBytes');
	const totalLimit = options.maximumBytes === undefined
		? undefined
		: positiveInteger(options.maximumBytes, 'maximumBytes');
	const reader = readers.open(source, options);
	let totalBytes = 0;
	let parts: Uint8Array[] = [];
	let lineBytes = 0;

	try {
		while (true) {
			throwIfAborted(options.signal);
			const next = await reader.read();
			throwIfAborted(options.signal);
			if (next.done) break;
			const chunk = next.value;
			totalBytes += chunk.byteLength;
			if (totalLimit !== undefined && totalBytes > totalLimit) {
				throw new StreamLimitError('bytes', totalLimit, totalBytes);
			}
			let start = 0;
			for (let index = 0; index < chunk.byteLength; index += 1) {
				if (chunk[index] !== 0x0a) continue;
				appendLinePart(parts, chunk.subarray(start, index), maximum, lineBytes);
				lineBytes += index - start;
				// Decode only after joining the complete line, so a UTF-8 character may span chunks.
				yield decodeLine(parts, lineBytes, options.fatal);
				throwIfAborted(options.signal);
				parts = [];
				lineBytes = 0;
				start = index + 1;
			}
			if (start < chunk.byteLength) {
				const part = chunk.subarray(start);
				appendLinePart(parts, part, maximum, lineBytes);
				lineBytes += part.byteLength;
			}
		}
		if (lineBytes > 0) yield decodeLine(parts, lineBytes, options.fatal);
	} finally {
		void reader.close('ReadableStream line iteration ended early.');
	}
}

/** Append one byte segment after enforcing the per-line byte limit. */
export function appendLinePart(
	parts: Uint8Array[],
	part: Uint8Array,
	maximum: number | undefined,
	current: number,
): void {
	const actual = current + part.byteLength;
	if (maximum !== undefined && actual > maximum) throw new StreamLineLimitError(maximum, actual);
	if (part.byteLength > 0) parts.push(part);
}

/** Decode one complete line and remove a CR immediately before LF or end-of-stream. */
export function decodeLine(parts: readonly Uint8Array[], bytes: number, fatal = false): string {
	if (bytes === 0) return '';
	const joined = new Uint8Array(bytes);
	let offset = 0;
	for (const part of parts) {
		joined.set(part, offset);
		offset += part.byteLength;
	}
	const end = joined[joined.byteLength - 1] === 0x0d ? joined.byteLength - 1 : joined.byteLength;
	return new TextDecoder('utf-8', { fatal }).decode(joined.subarray(0, end));
}
