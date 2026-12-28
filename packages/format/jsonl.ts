/** Read or write newline-delimited JSON without collecting the whole input. @module */
import { JsonParseStream, JsonStringifyStream } from '@std/json';
import { TextLineStream } from '@std/streams';
import type { JsonValue } from '@std/json';

export { JsonParseStream, JsonStringifyStream };
export type { JsonValue, StringifyStreamOptions } from '@std/json';

/**
 * Split text into lines, then parse each nonblank line as JSON. Input chunks may
 * end anywhere. Invalid JSON fails the output stream where the bad line is read.
 *
 * @example Read two records that arrived in three chunks
 * ```ts
 * import { parse } from '@okikio/format/jsonl';
 *
 * const chunks = new ReadableStream<string>({
 *   start(controller) {
 *     controller.enqueue('{"id":');
 *     controller.enqueue('1}\n{"id":2}');
 *     controller.close();
 *   },
 * });
 * console.log(await Array.fromAsync(parse(chunks))); // [{ id: 1 }, { id: 2 }]
 * ```
 */
export function parse(chunks: ReadableStream<string>): ReadableStream<JsonValue> {
	return chunks.pipeThrough(new TextLineStream()).pipeThrough(new JsonParseStream());
}
