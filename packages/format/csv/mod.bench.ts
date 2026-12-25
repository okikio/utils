import { parse as parseNpm } from 'csv-parse/sync';
import { run } from '@okikio/tools/bench/package';
import { parse as parseRows } from '@std/csv/parse';
import { bench, do_not_optimize, group } from 'mitata';

import * as csv from '@okikio/format/csv';
import { rows as typedRows } from '@okikio/format/csv/validate';
import * as schema from '@okikio/schema';

const encoder = new TextEncoder();
const smallText = 'Company,Website\nNorthstar,https://northstar.example\n';
const smallBytes = encoder.encode(smallText);
const representativeText = [
	'Company,Domain,Website,Email,Employees',
	...Array.from(
		{ length: 10_000 },
		(_, index) =>
			`Company ${index},company-${index}.example,https://company-${index}.example,hello@company-${index}.example,${
				index % 500
			}`,
	),
].join('\n');
const representativeBytes = encoder.encode(representativeText);

/** Present benchmark bytes as deterministic chunks so streaming measurements include chunk-split handling. */
function chunks(bytes: Uint8Array, size = 64 * 1024): ReadableStream<Uint8Array> {
	let offset = 0;
	return new ReadableStream({
		pull(controller) {
			if (offset >= bytes.byteLength) {
				controller.close();
				return;
			}
			const end = Math.min(offset + size, bytes.byteLength);
			controller.enqueue(bytes.subarray(offset, end));
			offset = end;
		},
	});
}

/** Read every row and keep none. */
async function streamRows(): Promise<number> {
	await using document = await csv.parseStream(chunks(representativeBytes));
	let count = 0;
	for await (const _row of document.rows) count++;
	return count;
}

group('CSV collecting', () => {
	bench('csv.parseBytes: 2-row startup', () => {
		do_not_optimize(csv.parseBytes(smallBytes));
	});

	bench('csv.parseBytes: 10k rows × 5 columns', () => {
		do_not_optimize(csv.parseBytes(representativeBytes));
	});
});

group('CSV tokenizer cost reference: no header selection, diagnostics or document metadata', () => {
	bench('@std/csv raw records: 10001 rows including header', () => {
		do_not_optimize(parseRows(representativeText, { fieldsPerRecord: -1 }));
	});
});

group('CSV tokenizer cost reference: npm parser without document projection', () => {
	bench('csv-parse/sync raw records: 10001 rows including header', () => do_not_optimize(parseNpm(representativeText)));
});

group('CSV streaming', () => {
	bench('csv.parseStream: 10k rows × 5 columns, 64 KiB chunks', async () => {
		do_not_optimize(await streamRows());
	});
});

// Quoting, embedded newlines and Unicode stress decoder/tokenizer boundaries.
const quotedCells = Array.from({ length: 256 }, (_, index) => [`雪-${index}`, `a,"b"\n${index}`, 'x'.repeat(1024)]);
const quotedText = [
	'Name,Note,Payload',
	...quotedCells.map((cells) => cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',')),
].join('\r\n');
const quotedBytes = encoder.encode(quotedText);
/** Read the same cells across many decoder and quote boundaries. */
async function quotedStream(): Promise<number> {
	await using document = await csv.parseStream(chunks(quotedBytes, 31));
	let count = 0;
	for await (const _row of document.rows) count++;
	return count;
}
group('CSV difficult decoder boundaries', () => {
	bench(
		'256 quoted Unicode/newline rows × 1 KiB payload, collecting',
		() => do_not_optimize(csv.parseBytes(quotedBytes)),
	);
	bench(
		'256 quoted Unicode/newline rows × 1 KiB payload, 31-byte chunks',
		async () => do_not_optimize(await quotedStream()),
	);
});
const ImportSchema = schema.object({ company: schema.string() });
/** Both variants own and release the streaming parser and validate each selected row once. */
async function validateRows(manual: boolean): Promise<number> {
	await using document = await csv.parseStream(chunks(representativeBytes), { headerRow: 1 });
	let count = 0;
	if (manual) {
		for await (const row of document.rows) {
			do_not_optimize(
				await schema.validate(ImportSchema, { company: row.values[0] }, { maximumIssues: 4, maximumPathLength: 8 }),
			);
			count++;
		}
	} else {
		for await (
			const _result of typedRows(ImportSchema, document.rows, {
				columns: { company: 0 },
				maximumColumns: 10,
				maximumRows: 10_000,
				maximumIssues: 4,
				maximumPathLength: 8,
				onInvalid: 'throw',
			})
		) {
			count++;
		}
	}
	return count;
}
group('CSV 10,000 typed rows, one explicitly selected text column', () => {
	bench('owned row validation', async () => do_not_optimize(await validateRows(false)));
	bench('manual stream and validation, success corpus', async () => do_not_optimize(await validateRows(true)));
});
await run();
