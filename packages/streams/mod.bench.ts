/** Measure bounded reader/framing cost separately from native trusted-source UTF-8 conversion. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as text from '@okikio/streams/text';
import * as frame from '@okikio/streams/frame';
import * as json from '@okikio/streams/json';
import { iterable } from '@okikio/streams';
import * as schema from '@okikio/schema';

/** Lazy chunks share the fixture; readers own only their current chunk and required carry. */
function source(bytes: Uint8Array<ArrayBuffer>, size = 4096): ReadableStream<Uint8Array<ArrayBuffer>> {
	let offset = 0;
	return new ReadableStream({
		pull(controller) {
			if (offset >= bytes.length) controller.close();
			else {
				controller.enqueue(bytes.subarray(offset, offset + size));
				offset += size;
			}
		},
	}, { highWaterMark: 0 });
}

/** Both decoders and framing read the same prepared bytes through a fresh source per sample. */
function prepare(size: number) {
	const bytes = Uint8Array.from({ length: size }, (_, index) => 97 + index % 26);
	const policy = { maximumBytes: size, maximumChunkBytes: 4096, maximumFrameBytes: 4096, incomplete: 'emit' as const };
	const framed = async function (): Promise<number> {
		let count = 0;
		const input = source(bytes);
		for await (const chunk of frame.fixed(input, 4096, policy)) {
			count += chunk.length;
		}
		return count;
	};
	const decoded = async function (native = false): Promise<number> {
		let count = 0;
		// Both candidates construct exactly one source over the same fixture.
		const input = source(bytes);
		const nativeSource: ReadableStream<BufferSource> = input;
		const chunks = native
			? iterable(nativeSource.pipeThrough(new TextDecoderStream('utf-8', { fatal: true })))
			: text.decode(input, { ...policy, fatal: true, ignoreBOM: false });
		for await (const chunk of chunks) {
			count += chunk.length;
		}
		return count;
	};

	return { framed, decoded };
}
const sizes = [1024, 1024 * 1024];
const inputs = new Map(sizes.map((size) => [size, prepare(size)]));
group('UTF-8/framing, 4 KiB source chunks', () => {
	bench('bounded fixed framing ($bytes bytes)', function* (state) {
		const { framed } = inputs.get(state.get('bytes'))!;
		yield async () => do_not_optimize(await framed());
	}).args('bytes', sizes);
	bench('bounded native decoder iterator ($bytes bytes)', function* (state) {
		const { decoded } = inputs.get(state.get('bytes'))!;
		yield async () => do_not_optimize(await decoded());
	}).args('bytes', sizes);
	bench('native decoder stream trusted-source reference ($bytes bytes)', function* (state) {
		const { decoded } = inputs.get(state.get('bytes'))!;
		yield async () => do_not_optimize(await decoded(true));
	}).args('bytes', sizes);
});

const lines = new TextEncoder().encode(Array.from({ length: 1000 }, (_, index) => String(index)).join('\n'));
const NumberSchema = schema.number();
/** Consume the entire fixed JSONL corpus under explicit limits and retain a checksum so decoding work remains observable. */
async function records(): Promise<number> {
	let sum = 0;
	for await (
		const record of json.decode(NumberSchema, source(lines), {
			maximumBytes: lines.length,
			maximumChunkBytes: 4096,
			maximumLineBytes: 16,
			maximumItems: 1000,
			maximumIssues: 1,
			maximumPathLength: 8,
			errors: 'throw',
		})
	) {
		if (record.kind !== 'value') throw new Error('Unexpected JSONL failure.');
		sum += record.value;
	}
	return sum;
}
group('typed JSONL: 1000 numbers, bounded records/lines/issues', () => {
	bench('decode and validate once', async () => {
		do_not_optimize(await records());
	});
});
await run();
