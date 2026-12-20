// @benchmark optional
/** Time 24 committed operations against a local WAL file with independent worker connections. */
import { deepEqual } from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { DatabaseSync } from 'node:sqlite';
import * as sqlite from '@okikio/storage/actors/sqlite';
import * as actors from '@okikio/workflow/actors';
import { Counter } from '../tests/workflows/scenarios/actors/counter.ts';

const directory = await mkdtemp(join(tmpdir(), 'utils-actor-sqlite-bench-'));
const path = join(directory, 'actors.sqlite');
const samples = process.argv.includes('--check') ? 1 : 24;
const commands = 24;
const concurrency = 4;

/** Round-robin submissions preserve the expected total within each actor. Measure only claim and settlement. */
async function measure(database: DatabaseSync, stores: readonly sqlite.ActorStore[], count: number, sample: number) {
	const scope = `bench-${count}-${sample}`;
	const references = Array.from(
		{ length: count },
		(_, index) => actors.open(Counter, { store: stores[0]!, scope, id: String(index) }),
	);
	const tickets = [];
	for (let index = 0; index < commands; index++) {
		const actor = references[index % count]!;
		const sequence = Math.floor(index / count) + 1;
		tickets.push({ actor, ticket: await actor.submit({ by: 1 }, { key: String(sequence) }), sequence });
	}
	const start = performance.now();
	const completed = await Promise.all(stores.map(async (store) => {
		let settled = 0;
		while (settled <= commands) {
			const result = await actors.step(Counter, { store, scope });
			if (result.type === 'idle') return settled;
			deepEqual(result.type, 'committed');
			settled++;
		}
		throw new Error('A worker committed more work than the fixture admitted.');
	}));
	const milliseconds = performance.now() - start;
	deepEqual(completed.reduce((sum, value) => sum + value, 0), commands);
	for (const { actor, ticket, sequence } of tickets) {
		deepEqual(await actor.status(ticket), { type: 'committed', reply: sequence });
	}
	database.prepare('DELETE FROM utils_actor_work WHERE scope = ?').run(scope);
	database.prepare('DELETE FROM utils_actor_states WHERE scope = ?').run(scope);
	return milliseconds;
}

try {
	using database = new DatabaseSync(path);
	database.exec('PRAGMA journal_mode = WAL');
	sqlite.migrate({ database });
	const peers = Array.from({ length: concurrency }, () => new DatabaseSync(path));
	try {
		const stores = peers.map((connection) => sqlite.open({ database: connection }));
		const results = [];
		for (const count of [1, 8]) {
			const times: number[] = [];
			for (let sample = 0; sample < samples; sample++) times.push(await measure(database, stores, count, sample));
			times.sort((left, right) => left - right);
			const at = (fraction: number) => times[Math.ceil(times.length * fraction) - 1]!;
			results.push({ actors: count, connections: concurrency, commands, samples, p50Ms: at(0.5), p95Ms: at(0.95) });
		}
		console.table(results);
	} finally {
		for (const peer of peers) peer.close();
	}
} finally {
	await rm(directory, { recursive: true, force: true });
}
