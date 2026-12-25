/** Complete parsing pays for an XML tree; streaming pays for incremental callbacks and owned cleanup. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as sitemap from '@okikio/format/sitemap';
for (const count of [1, 1_000, 10_000]) {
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
	group(`sitemap ${count} distinct locations: ${bytes.length} UTF-8 bytes`, () => {
		bench('complete inspection retaining records', () => {
			do_not_optimize(sitemap.inspect(input, limits));
		});
		bench('streamed callbacks, no retained records', async () => {
			do_not_optimize(await stream());
		});
	});
}

for (const count of [1000, 10000]) {
	const text = '<urlset>' + ('<url><loc>https://example.com/repeated</loc></url>'.repeat(count)) + '</urlset>';
	const input = { text, url: 'https://example.com/sitemap.xml' };
	const limits = { maximumCodeUnits: text.length, maximumRecords: 1, maximumUrlLength: 200, maximumProblems: 2 };
	group(`duplicate-heavy complete XML ${count}, one retained identity`, () => {
		bench('bounded identity merging with complete XML tree', () => do_not_optimize(sitemap.inspect(input, limits)));
	});
}
await run();
