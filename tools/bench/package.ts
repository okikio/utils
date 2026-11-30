/** Package-local Mitata execution; fixture oracles run even when timing is disabled. @module */
import { run as measure } from 'mitata';
import process from 'node:process';
import * as usage from '@okikio/runtime/usage';

/** Preserve JSON for collection, fail throwing trials, and leave --check untimed. */
export async function run(): Promise<void> {
	if (process.argv.includes('--check')) return;
	const destination = process.argv.find((arg) => arg.startsWith('--resources='))?.slice(12);
	const before = process.memoryUsage();
	const started = destination === undefined ? undefined : await usage.read();
	if (process.argv.includes('--json')) {
		const output: string[] = [];
		await measure({ throw: true, colors: false, format: 'json', print: (line) => output.push(line) });
		await new Promise<void>((resolve, reject) => {
			process.stdout.write(output.join('\n') + '\n', (error) => error ? reject(error) : resolve());
		});
	} else {
		await measure({ throw: true, colors: false });
	}
	if (destination !== undefined && started !== undefined) {
		const after = process.memoryUsage();
		const ended = await usage.read();
		// Process peak memory comes from /proc on Linux. Other hosts report null instead of a guessed value.
		const peak = usage.delta(started, ended).memory.peakBytes;
		const { writeFile } = await import('node:fs/promises');
		await writeFile(
			destination,
			JSON.stringify(
				{
					scope:
						'Whole benchmark process including fixtures, warmup and timing. Top-level fixture disposal may follow this snapshot; not per-operation memory or a leak test.',
					peakRssBytes: peak === 'unavailable' ? null : Number(peak),
					usage: { before: usage.encode(started), after: usage.encode(ended) },
					beforeTimings: before,
					afterTimings: after,
					gc: 'Natural collection during Mitata; endpoint heap values are not forced-GC retained-memory measurements.',
				},
				null,
				2,
			) + '\n',
		);
	}
}
