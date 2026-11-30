import { ChannelProtocolError } from './errors.ts';

/** Parse bounded newline-delimited JSON frames without materializing an unbounded child stdout buffer. */
export async function* frames(
	input: ReadableStream<Uint8Array>,
	maximumBytes: number,
	signal?: AbortSignal,
): AsyncIterable<unknown> {
	const reader = input.getReader();
	const decoder = new TextDecoder('utf-8', { fatal: true });
	let parts: Uint8Array[] = [];
	let size = 0;
	const abort = (): void => {
		// Cancelling the dedicated protocol reader releases a pending `read()`.
		// The process owner still owns the process lifetime itself.
		void reader.cancel(signal?.reason).catch(() => {});
	};
	try {
		if (signal !== undefined) {
			signal.addEventListener('abort', abort, { once: true });
			if (signal.aborted) abort();
		}
		while (true) {
			const next = await reader.read();
			if (next.done) break;
			let start = 0;
			for (let index = 0; index < next.value.byteLength; index++) {
				if (next.value[index] !== 10) continue;
				const part = next.value.subarray(start, index);
				size += part.byteLength;
				if (size > maximumBytes) throw new ChannelProtocolError(`Process channel frame exceeds ${maximumBytes} bytes.`);
				if (part.byteLength > 0) parts.push(part);
				// Decode only a complete bounded frame. A UTF-8 character can span input
				// chunks, so decoding each pipe chunk separately would corrupt valid JSON.
				const bytes = concat(parts, size);
				parts = [];
				size = 0;
				start = index + 1;
				if (bytes.byteLength === 0) continue;
				let value: unknown;
				try {
					value = JSON.parse(decoder.decode(bytes));
				} catch (error) {
					throw new ChannelProtocolError('Process channel frame is not valid UTF-8 JSON.', error);
				}
				yield value;
			}
			if (start < next.value.byteLength) {
				const rest = next.value.subarray(start);
				size += rest.byteLength;
				if (size > maximumBytes) throw new ChannelProtocolError(`Process channel frame exceeds ${maximumBytes} bytes.`);
				parts.push(rest);
			}
		}
		if (size !== 0) throw new ChannelProtocolError('Process channel closed with an unterminated JSON frame.');
	} finally {
		signal?.removeEventListener('abort', abort);
		reader.releaseLock();
	}
}

/** Write one JSON frame after enforcing the configured UTF-8 byte limit. */
export async function writeFrame(
	writer: WritableStreamDefaultWriter<Uint8Array>,
	frame: unknown,
	maximumBytes: number,
): Promise<void> {
	let json: string;
	try {
		json = JSON.stringify(frame);
	} catch (error) {
		throw new ChannelProtocolError('Process channel frame is not JSON serializable.', error);
	}
	const bytes = new TextEncoder().encode(`${json}\n`);
	if (bytes.byteLength - 1 > maximumBytes) {
		throw new ChannelProtocolError(`Process channel frame exceeds ${maximumBytes} bytes.`, frame);
	}
	await writer.write(bytes);
}

/** Concatenate one already-bounded process protocol frame. */
export function concat(parts: readonly Uint8Array[], total: number): Uint8Array {
	const bytes = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.byteLength;
	}
	return bytes;
}
