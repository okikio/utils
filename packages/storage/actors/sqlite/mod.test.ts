import { DatabaseSync } from 'node:sqlite';
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as actors from '@okikio/workflow/actors';
import { checkQueue, checkRetention } from '../fixtures/contract.ts';
import { install } from './schema.ts';
import * as sqlite from './mod.ts';

const Counter = actors.define({
	kind: 'counter',
	version: '1',
	state: schema.number(),
	message: schema.number(),
	reply: schema.number(),
	initial: 0,
	receive(total, amount) {
		if (amount < 0) throw new Error('Cannot subtract');
		const next = total + amount;
		return { state: next, reply: next };
	},
});
const selection = { scope: 'tests', kind: Counter.kind, version: Counter.version };

describe('SQLite durable actor work', () => {
	it('persists one receipt per key and isolates independent actor IDs', async () => {
		using database = new DatabaseSync(':memory:');
		sqlite.migrate({ database });
		sqlite.migrate({ database });
		const store = sqlite.open({ database });
		const left = actors.open(Counter, { store, scope: selection.scope, id: 'left' });
		const right = actors.open(Counter, { store, scope: selection.scope, id: 'right' });
		const first = await left.submit(2, { key: 'first' });
		const second = await left.submit(3, { key: 'second' });
		const other = await right.submit(7, { key: 'first' });
		expect(await left.submit(2, { key: 'first' })).toEqual(first);
		await expect(left.submit(9, { key: 'first' })).rejects.toMatchObject({ code: 'key_conflict' });
		for (let index = 0; index < 3; index++) {
			expect((await actors.step(Counter, { store, scope: selection.scope })).type).toBe('committed');
		}
		expect(await left.status(first)).toEqual({ type: 'committed', reply: 2 });
		expect(await left.status(second)).toEqual({ type: 'committed', reply: 5 });
		expect(await right.status(other)).toEqual({ type: 'committed', reply: 7 });
		expect(await store.status({ ...first, key: 'unknown' })).toEqual({ type: 'missing' });
		expect(await store.compact({ ticket: second, limit: 1 })).toBe(1);
		expect(await left.status(first)).toEqual({ type: 'expired' });
		expect(await left.submit(2, { key: 'first' })).toEqual(first);
	});

	it('fences an expired worker and records a repair only for the observed generation', async () => {
		using database = new DatabaseSync(':memory:');
		sqlite.migrate({ database });
		const store = sqlite.open({ database });
		const counter = actors.open(Counter, { store, scope: selection.scope, id: 'recovery' });
		const ordered = await counter.submit(2, { key: 'ordered' });
		const failed = await counter.submit(-1, { key: 'failure' });
		const next = await counter.submit(5, { key: 'next' });
		const old = (await store.take(selection, 30_000))!;
		database.exec('UPDATE utils_actor_states SET ready = 0');
		expect(await store.finish(old, { state: 99, reply: 99 })).toBe(false);
		expect((await actors.step(Counter, { store, scope: selection.scope })).type).toBe('committed');
		expect(await counter.status(ordered)).toEqual({ type: 'committed', reply: 2 });
		expect((await actors.step(Counter, { store, scope: selection.scope })).type).toBe('blocked');
		expect(await counter.status(next)).toEqual({ type: 'pending' });
		await expect(counter.submit(4, { key: 'late' })).rejects.toMatchObject({ code: 'blocked' });
		const stopped = (await store.blocked(failed.address))!;
		const decision = { ...stopped, action: 'skip' as const, operator: 'support', reason: 'Invalid amount' };
		expect(await store.repair({ ...decision, generation: stopped.generation - 1 })).toBe(false);
		expect(await store.repair(decision)).toBe(true);
		expect(await store.repair(decision)).toBe(false);
		expect(await counter.status(failed)).toEqual({ type: 'skipped' });
		expect(await store.history(failed)).toMatchObject([{ action: 'skip', operator: 'support' }]);
		expect(await store.history({ ...failed, key: 'another-key' })).toEqual([]);
		await actors.step(Counter, { store, scope: selection.scope });
		expect(await counter.status(next)).toEqual({ type: 'committed', reply: 7 });
	});

	it('keeps a scheduled command ahead of subsequent admissions while traffic continues', async () => {
		using database = new DatabaseSync(':memory:');
		sqlite.migrate({ database });
		const store = sqlite.open({ database });
		const Scheduled = actors.define({
			...Counter,
			receive(total, amount) {
				const next = total + amount;
				return {
					state: next,
					reply: next,
					...(amount === 0 ? { schedule: { at: Number.MAX_SAFE_INTEGER, message: 50 } } : {}),
				};
			},
		});
		const counter = actors.open(Scheduled, { store, scope: selection.scope, id: 'schedule' });
		await counter.submit(0, { key: 'schedule' });
		await actors.step(Scheduled, { store, scope: selection.scope });
		const earlier = await counter.submit(1, { key: 'earlier' });
		database.exec('UPDATE utils_actor_states SET due = 0');
		const later = await Promise.all(
			Array.from({ length: 24 }, (_, index) => counter.submit(1, { key: `later-${index}` })),
		);
		expect(earlier.sequence).toBe(2);
		const ordered = later.toSorted((left, right) => left.sequence - right.sequence);
		expect(ordered.map((ticket) => ticket.sequence)).toEqual(Array.from({ length: 24 }, (_, index) => index + 4));
		for (let index = 0; index < 26; index++) await actors.step(Scheduled, { store, scope: selection.scope });
		expect(await counter.status(earlier)).toEqual({ type: 'committed', reply: 1 });
		expect(await counter.status(ordered[0]!)).toEqual({ type: 'committed', reply: 52 });
		expect(await counter.status(ordered[23]!)).toEqual({ type: 'committed', reply: 75 });
	});

	it('rejects an incomplete schema without filling in missing tables', () => {
		using database = new DatabaseSync(':memory:');
		database.exec('CREATE TABLE utils_actor_version (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL)');
		expect(() => sqlite.migrate({ database })).toThrow(/incomplete/);
		expect(database.prepare("SELECT count(*) AS count FROM sqlite_schema WHERE name = 'utils_actor_states'").get())
			.toMatchObject({ count: 0 });
	});
});

it('matches the shared work-queue model on SQLite', async () => {
	using database = new DatabaseSync(':memory:');
	sqlite.migrate({ database });
	await checkQueue(sqlite.open({ database }));
});

it('upgrades the original SQLite schema and preserves old tickets beyond 4096 commands', async () => {
	using database = new DatabaseSync(':memory:');
	database.exec('PRAGMA foreign_keys = ON');
	const old = install.replaceAll('2147483647', '4097').replaceAll('2147483646', '4096')
		.replace('VALUES (1, 2)', 'VALUES (1, 1)');
	database.exec(old);
	const store = sqlite.open({ database });
	// The fixture commits an old receipt before migration and checks it after compaction and upgrade.
	await checkRetention(store, ({ scope }) => {
		sqlite.migrate({ database });
		sqlite.migrate({ database });
		database.prepare('UPDATE utils_actor_states SET head = 4096, next = 4096 WHERE scope = ?').run(scope);
	});
	expect(database.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
});
