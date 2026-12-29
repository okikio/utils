/** Verify the saved results independently before summarizing the second job in each process. @module */
import { argv } from 'node:process';
import { readFile } from 'node:fs/promises';
import { deepStrictEqual, strictEqual } from 'node:assert/strict';

interface Sample {
	adapter: string;
	mode: string;
	phase: string;
	ms: number;
	cpuMs: number;
	rss: number;
	starts: number;
	calls: number;
	peak: number;
}

function median(values: number[]): number {
	values.sort((a, b) => a - b);
	const middle = values.length / 2;
	return Math.round((values[middle - 1]! + values[middle]!) * 5) / 10;
}
const samples: Sample[] = [];
for (const line of (await readFile(argv[2]!, 'utf8')).trim().split('\n')) {
	const row = JSON.parse(line) as Sample & { titles: string[] };
	const crawl = row.mode === 'crawl';
	const expected = Array.from({ length: crawl ? 25 : 32 }, (_, id) => crawl ? 'Page ' + id : String(id));
	deepStrictEqual(row.titles, expected);
	strictEqual(row.calls, expected.length);
	samples.push(row);
}
strictEqual(samples.length, 128);
for (const mode of ['chain', 'crawl']) {
	for (const adapter of ['cold', 'live', 'local', 'dbos']) {
		const group = samples.filter((sample) => sample.mode === mode && sample.adapter === adapter);
		strictEqual(group.filter((sample) => sample.phase === 'first').length, 8);
		const rows = group.filter((sample) => sample.phase === 'repeat');
		strictEqual(rows.length, 8);
		const times = rows.map((row) => row.ms);
		console.log({
			mode,
			adapter,
			wallMs: median(times),
			rangeMs: [Math.min(...times), Math.max(...times)].map((ms) => Math.round(ms * 10) / 10),
			cpuMs: median(rows.map((r) => r.cpuMs)),
			rssMiB: median(rows.map((r) => r.rss / 1048576)),
			starts: rows.map((r) => r.starts),
			peakReads: rows.map((r) => r.peak),
		});
	}
}
