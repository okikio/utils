/** Verify the saved results independently before summarizing fresh or warmed workers. @module */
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
	return (values[middle - 1]! + values[middle]!) / 2;
}
/** Each file contains eight processes with the same adapter and workload.
 * Weight each process equally, even if one worker pauses during a crawl. */
function reportWarm(samples: Sample[]): void {
	const { mode, adapter } = samples[0]!;
	const wall: number[] = [];
	const cpu: number[] = [];
	for (let start = 0; start < samples.length; start += 16) {
		const rows = samples.slice(start, start + 16);
		for (const [index, row] of rows.entries()) {
			strictEqual(row.mode, mode);
			strictEqual(row.adapter, adapter);
			strictEqual(row.phase, index < 4 ? 'first' : 'repeat');
		}
		const measured = rows.slice(4);
		wall.push(median(measured.map((row) => row.ms)));
		cpu.push(median(measured.map((row) => row.cpuMs)));
	}
	console.log({ mode, adapter, wallMs: median(wall), cpuMs: median(cpu) });
}

/** Keep the original second-job report comparable to earlier runs. */
function reportFresh(samples: Sample[]): void {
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
				wallMs: Math.round(10 * median(times)) / 10,
				rangeMs: [Math.min(...times), Math.max(...times)].map((ms) => Math.round(ms * 10) / 10),
				cpuMs: Math.round(10 * median(rows.map((r) => r.cpuMs))) / 10,
				rssMiB: Math.round(10 * median(rows.map((r) => r.rss / 1048576))) / 10,
				starts: rows.map((r) => r.starts),
				peakReads: rows.map((r) => r.peak),
			});
		}
	}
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
if (argv.includes('--warm')) reportWarm(samples);
else reportFresh(samples);
