// @benchmark optional
/**
 * Compare one contended actor with independent actors on one disposable database.
 * Pre-admit the same number of commands for each sample. Time claiming and committing them,
 * then read every receipt against the expected per-actor sequence before accepting the sample.
 * @module
 */
import { deepEqual, equal } from 'node:assert/strict';
import process from 'node:process';
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/actors/postgres';
import * as actors from '@okikio/workflow/actors';
import { Counter } from '../tests/workflows/scenarios/actors/counter.ts';

const url = process.env.UTILS_BENCH_DATABASE_URL;
if (!url) throw new TypeError('Set UTILS_BENCH_DATABASE_URL to a disposable PostgreSQL database.');
const workers = 4;
const commands = 24;
const repeats = process.argv.includes('--check') ? 1 : 24;
const database = postgresjs(url, { max: workers, connect_timeout: 5, onnotice() {} });
const store = postgres.open({ database });

async function trial(count: number): Promise<number> {
	const scope = 'actors-bench-' + crypto.randomUUID();
	try {
		const references = Array.from(
			{ length: count },
			(_, index) => actors.open(Counter, { store, scope, id: String(index) }),
		);
		const tickets = [];
		for (let index = 0; index < commands; index++) {
			const actor = references[index % count]!;
			const sequence = Math.floor(index / count) + 1;
			tickets.push({ actor, sequence, ticket: await actor.submit({ by: 1 }, { key: String(sequence) }) });
		}

		const start = performance.now();
		const lanes = await Promise.allSettled(Array.from({ length: workers }, async () => {
			for (let committed = 0; committed <= commands; committed++) {
				const turn = await actors.step(Counter, { store, scope });
				if (turn.type === 'idle') return committed;
				equal(turn.type, 'committed');
			}
			throw new Error('One worker committed more than the pre-admitted batch.');
		}));
		const milliseconds = performance.now() - start;

		let committed = 0;
		for (const lane of lanes) {
			if (lane.status === 'rejected') throw lane.reason;
			committed += lane.value;
		}
		equal(committed, commands);
		for (const { actor, sequence, ticket } of tickets) {
			equal(ticket.sequence, sequence);
			deepEqual(await actor.status(ticket), { type: 'committed', reply: sequence });
		}
		return milliseconds;
	} finally {
		await database.begin(async (sql) => {
			await sql`delete from utils_actors.messages where scope = ${scope}`;
			await sql`delete from utils_actors.actors where scope = ${scope}`;
		});
	}
}

try {
	await postgres.migrate({ database });
	const [settings] = await database`
		select current_setting('server_version') as version,
			current_setting('fsync') as fsync,
			current_setting('synchronous_commit') as synchronous_commit,
			current_setting('full_page_writes') as full_page_writes
	`;
	const counts = [1, 8] as const;
	const samples = { 1: [] as number[], 8: [] as number[] };
	for (const count of counts) await trial(count);
	for (let index = 0; index < repeats; index++) {
		// Alternate order to avoid assigning database warm-up or drift to one topology.
		for (const count of index % 2 === 0 ? counts : [8, 1] as const) samples[count].push(await trial(count));
	}
	const series = counts.map((count) => {
		const values = samples[count].toSorted((a, b) => a - b);
		const percentile = (fraction: number) => values[Math.ceil(values.length * fraction) - 1];
		return { actors: count, p50Ms: percentile(0.5), p95Ms: percentile(0.95), samplesMs: samples[count] };
	});
	const report = { runtime: process.version, database: settings, workers, commands, series };
	if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
	else console.table(series.map(({ samplesMs, ...sample }) => ({ ...sample, samples: samplesMs.length })));
} finally {
	await database.end({ timeout: 2 });
}
