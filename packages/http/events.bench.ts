/** STD message framing with explicit bound/ownership costs; JSONL includes native response consumption. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { ServerSentEventParseStream } from '@std/http/server-sent-event-parse-stream';
import { readable } from '@okikio/streams';
import * as events from '@okikio/http/events';
import { jsonl, jsonlCompletion } from '@okikio/http/response';

const counts = [1, 1_000];
const sizes = [1, 65536];
const dimensions = { size: sizes, count: counts };

/** Reuse identical UTF-8 chunks for both parsers. Each invocation still creates its own stream. */
function prepare(count: number) {
	const bytes = new TextEncoder().encode(
		Array.from({ length: count }, (_, index) => `id:${index}\ndata:é-${index}\n\n`).join(''),
	);

	const readers = new Map(sizes.map((size) => {
		const chunks = Array.from(
			{ length: Math.ceil(bytes.length / size) },
			(_, index) => bytes.slice(index * size, (index + 1) * size),
		);
		/** Read the same chunks to EOF; only the direct candidate needs a separate pipe. */
		const read = async function (bounded: boolean): Promise<number> {
			let seen = 0;
			const source = readable(chunks);
			const parser = bounded ? undefined : new ServerSentEventParseStream();
			const joined = parser === undefined ? undefined : source.pipeTo(parser.writable);
			const messages = parser === undefined
				? events.read(source, {
					maximumBytes: bytes.length,
					maximumEventBytes: 64,
					maximumChunkBytes: size,
					maximumEvents: count,
				})
				: parser.readable;
			for await (const _message of messages) seen++;
			await joined;
			return seen;
		};

		return [size, read] as const;
	}));
	const records = Array.from({ length: count }, (_, value) => ({ value }));
	/** Include response construction, body consumption, and the completion join. */
	const response = async function (): Promise<number> {
		const native = jsonl(readable(records), {
			maximumBytes: count * 16,
			maximumRecordBytes: 16,
			maximumItems: count,
			projection: { maximumDepth: 2, maximumNodes: 4, maximumStringCodeUnits: 8 },
		});
		const text = await native.text();
		await jsonlCompletion(native);
		return text.length;
	};

	return { readers, response };
}
const fixtures = new Map(counts.map((count) => [count, prepare(count)] as const));

group('SSE', () => {
	bench('bounded owned parser, $count records; $size byte chunks', function* (state) {
		const { readers } = fixtures.get(state.get('count'))!;
		const read = readers.get(state.get('size'))!;
		yield async () => do_not_optimize(await read(true));
	}).args(dimensions);
	bench('direct STD parser reference without bounds, $count records; $size byte chunks', function* (state) {
		const { readers } = fixtures.get(state.get('count'))!;
		const read = readers.get(state.get('size'))!;
		yield async () => do_not_optimize(await read(false));
	}).args(dimensions);
});
group('JSONL, bounded copy and native completion', () => {
	bench('construct and fully consume response, $count values', function* (state) {
		const { response } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await response());
	}).args('count', counts);
});
await run();
