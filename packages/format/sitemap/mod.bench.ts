/** Complete parsing pays for an XML tree; streaming pays for incremental callbacks and owned cleanup. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as sitemap from '@okikio/format/sitemap';

const documents = new Map([1, 1_000, 10_000].map((count) => {
	const text = '<urlset>' + Array.from({ length: count }, (_, index) =>
		`<url><loc>https://example.com/${index}</loc></url>`).join('') +
		'</urlset>';
	const input = { text, url: 'https://example.com/sitemap.xml' };
	const limits = { maximumCodeUnits: text.length, maximumRecords: count, maximumUrlLength: 200, maximumProblems: 8 };
	const bytes = new TextEncoder().encode(text);
	/** Create a fresh byte stream for each run. */
	const stream = async function (): Promise<number> {
		let seen = 0;
		let offset = 0;
		const source = new ReadableStream<Uint8Array>({
			pull(controller) {
				if (offset === bytes.length) return controller.close();
				const end = Math.min(offset + 4096, bytes.length);
				controller.enqueue(bytes.subarray(offset, end));
				offset = end;
			},
		});
		await sitemap.parseStream({
			stream: source,
			url: input.url,
			maxBytes: bytes.length,
			onRecord() {
				seen++;
			},
		});
		return seen;
	};
	return [`${count} distinct locations: ${bytes.length} UTF-8 bytes`, { input, limits, stream }] as const;
}));
const sizes = [...documents.keys()];

group('sitemap', () => {
	bench('complete inspection retaining records, $size', function* (state) {
		const { input, limits } = documents.get(state.get('size'))!;
		yield () => do_not_optimize(sitemap.inspect(input, limits));
	}).args('size', sizes);
	bench('streamed callbacks, no retained records, $size', function* (state) {
		const { stream } = documents.get(state.get('size'))!;
		yield async () => do_not_optimize(await stream());
	}).args('size', sizes);
});

group('duplicate-heavy complete XML, one retained identity', () => {
	bench('bounded identity merging with complete XML tree, $count records', function* (state) {
		const count: number = state.get('count');
		const text = '<urlset>' + ('<url><loc>https://example.com/repeated</loc></url>'.repeat(count)) + '</urlset>';
		const input = { text, url: 'https://example.com/sitemap.xml' };
		const limits = { maximumCodeUnits: text.length, maximumRecords: 1, maximumUrlLength: 200, maximumProblems: 2 };
		yield () => do_not_optimize(sitemap.inspect(input, limits));
	}).args('count', [1_000, 10_000]);
});

await run();
