/** The queue contract, as tests that run against every kind of SQLite connection. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as queue from '@okikio/scheduler/queue';
import * as schema from '@okikio/schema';
import * as sqlite from '../mod.ts';
import type { Database } from '../mod.ts';

/** A connection that one test owns. */
export interface Owned {
	readonly database: Database;
	close(): void;
}

/** Queue settings that a test can change. */
type Settings = Partial<
	Pick<
		sqlite.Options<ReturnType<typeof schema.string>, ReturnType<typeof schema.string>>,
		'capacity' | 'retention' | 'maximumBytes' | 'maximumWaiters' | 'contract' | 'pollMilliseconds'
	>
>;

/** Open a text queue that polls fast. */
export function text(database: Database, settings: Settings = {}, namespace = 'test') {
	return sqlite.open({
		database,
		namespace,
		contract: 'v1',
		input: schema.string(),
		output: schema.string(),
		pollMilliseconds: 5,
		...settings,
	});
}

/** Wait for real time to pass a short lease. */
const pause = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

/** Register every case for one kind of connection. */
export function cases(connect: () => Owned | Promise<Owned>): void {
	/** Run one case on a new migrated database. */
	const test = (name: string, body: (database: Database, ctx: context.Context) => Promise<void>) =>
		it(name, async () => {
			const owned = await connect();
			try {
				await sqlite.migrate({ database: owned.database });
				await using ctx = context.create({ id: 'worker' });
				await body(owned.database, ctx);
			} finally {
				owned.close();
			}
		});

	test('claims by priority, then in admission order, and returns the saved result', async (database, ctx) => {
		await using jobs = text(database);
		const low = await jobs.add(ctx, 'low');
		await jobs.add(ctx, 'high', { priority: 2 });
		await jobs.add(ctx, 'low again');
		const claims = await jobs.claim(ctx, { limit: 3 });
		expect(claims.map(({ value }) => value)).toEqual(['high', 'low', 'low again']);
		expect(claims[0]!.attempt).toBe(1);
		await jobs.complete(ctx, claims[1]!, 'done');
		expect(await jobs.result(ctx, low)).toBe('done');
		expect(await jobs.claim(ctx)).toEqual([]);
	});

	test('keeps work for a second view, and one key gives one item', async (database, ctx) => {
		const first = text(database);
		const ref = await first.add(ctx, 'work', { key: 'same' });
		await first.close();
		await using second = text(database);
		expect(await second.add(ctx, 'other', { key: 'same' })).toEqual(ref);
		expect((await second.claim(ctx))[0]!.value).toBe('work');
	});

	test('gives an expired claim to another worker and refuses the first worker', async (database, ctx) => {
		await using jobs = text(database);
		await jobs.add(ctx, 'work');
		const [stale] = await jobs.claim(ctx, { owner: 'a', duration: { milliseconds: 1 } });
		await pause(5);
		const [fresh] = await jobs.claim(ctx, { owner: 'b' });
		expect(fresh!.attempt).toBe(2);
		await expect(jobs.complete(ctx, stale!, 'late')).rejects.toThrow(queue.StaleClaimError);
		await expect(jobs.renew(ctx, stale!, { seconds: 1 })).rejects.toThrow(queue.StaleClaimError);
		await expect(jobs.retry(ctx, stale!)).rejects.toThrow(queue.StaleClaimError);
		await expect(jobs.cancel(ctx, stale!)).rejects.toThrow(queue.StaleClaimError);
		await jobs.complete(ctx, fresh!, 'done');
	});

	test('refuses an expired claim even when no other worker took the item', async (database, ctx) => {
		await using jobs = text(database);
		await jobs.add(ctx, 'work');
		const [claim] = await jobs.claim(ctx, { duration: { milliseconds: 1 } });
		await pause(5);
		await expect(jobs.complete(ctx, claim!, 'late')).rejects.toThrow(queue.StaleClaimError);
	});

	test('extends a live claim', async (database, ctx) => {
		await using jobs = text(database);
		await jobs.add(ctx, 'work');
		const [claim] = await jobs.claim(ctx, { duration: { seconds: 5 } });
		const renewed = await jobs.renew(ctx, claim!, { seconds: 60 });
		expect(renewed.expiresAt.epochMilliseconds).toBeGreaterThan(claim!.expiresAt.epochMilliseconds);
		expect(renewed.value).toBe('work');
		await jobs.complete(ctx, renewed, 'done');
	});

	test('counts delayed work as queued, and does not claim it early', async (database, ctx) => {
		await using jobs = text(database);
		// An hour, so that a slow machine cannot reach the moment before the claim.
		await jobs.add(ctx, 'later', { availableAt: ctx.clock.now().add({ hours: 1 }) });
		expect(await jobs.claim(ctx)).toEqual([]);
		expect((await jobs.stats()).queued).toBe(1);
		const soon = await jobs.add(ctx, 'soon', { availableAt: ctx.clock.now().add({ milliseconds: 20 }) });
		expect(await jobs.wait(ctx, soon)).toBe('claimable');
		expect((await jobs.claim(ctx)).map(({ value }) => value)).toEqual(['soon']);
	});

	test('retries with a delay and a new priority', async (database, ctx) => {
		await using jobs = text(database);
		await jobs.add(ctx, 'first');
		await jobs.add(ctx, 'second');
		const [claim] = await jobs.claim(ctx);
		await jobs.retry(ctx, claim!, { priority: -1 });
		expect((await jobs.claim(ctx, { limit: 2 })).map(({ value, attempt }) => [value, attempt])).toEqual([
			['second', 1],
			['first', 2],
		]);
	});

	test('wakes a waiting worker, and ends the wait on cancel and on close', async (database, ctx) => {
		const jobs = text(database);
		const claims = jobs.claim(ctx, { wait: true });
		await jobs.add(ctx, 'work');
		expect((await claims)[0]!.value).toBe('work');

		const stop = new AbortController();
		await using child = context.create({ id: 'child', signal: stop.signal });
		const cancelled = jobs.claim(child, { wait: true });
		cancelled.catch(() => {});
		await pause(15);
		stop.abort(new Error('stop'));
		await expect(cancelled).rejects.toThrow('stop');

		const open = jobs.claim(ctx, { wait: true });
		open.catch(() => {});
		await pause(15);
		await jobs.close();
		await expect(open).rejects.toThrow(queue.QueueClosedError);
		await expect(jobs.add(ctx, 'late')).rejects.toThrow(queue.QueueClosedError);
	});

	test('saves failures and cancellations, and copies a failed item once', async (database, ctx) => {
		await using jobs = text(database);
		const bad = await jobs.add(ctx, 'bad', { priority: 3 });
		const [claim] = await jobs.claim(ctx);
		await expect(jobs.redrive(ctx, bad, { key: 'again' })).rejects.toThrow('retained failed or cancelled');
		await jobs.fail(ctx, claim!, { id: 'smtp', message: 'refused', data: { code: 550 } });
		await expect(jobs.result(ctx, bad)).rejects.toMatchObject({ failure: { id: 'smtp', data: { code: 550 } } });

		const copy = await jobs.redrive(ctx, bad, { key: 'again' });
		expect(await jobs.redrive(ctx, bad, { key: 'again' })).toEqual(copy);
		expect((await jobs.inspect({ limit: 10, maximumScanned: 10 })).entries[1]).toEqual({
			id: copy.id,
			state: 'queued',
			priority: 3,
			attempt: 0,
			redrivenFrom: bad.id,
		});
		await jobs.cancel(ctx, copy, 'not needed');
		await jobs.cancel(ctx, copy);
		await expect(jobs.result(ctx, copy)).rejects.toThrow(queue.QueueItemCancelledError);
		await expect(jobs.cancel(ctx, { id: 'unknown' })).rejects.toThrow(queue.QueueItemNotFoundError);
		expect(await jobs.claim(ctx, { ref: copy, wait: true })).toEqual([]);
	});

	test('refuses work above the capacity, and frees the place when an item ends', async (database, ctx) => {
		await using jobs = text(database, { capacity: 1 });
		await jobs.add(ctx, 'one', { key: 'one' });
		await expect(jobs.add(ctx, 'two')).rejects.toThrow(queue.QueueCapacityError);
		await jobs.add(ctx, 'one', { key: 'one' });
		const [claim] = await jobs.claim(ctx);
		await expect(jobs.add(ctx, 'two')).rejects.toThrow(queue.QueueCapacityError);
		await jobs.complete(ctx, claim!, 'done');
		await jobs.add(ctx, 'two');
	});

	test('deletes the oldest results by number and by age, never active work', async (database, ctx) => {
		await using jobs = text(database, { retention: { limit: 2, duration: { hours: 1 } } });
		const refs = [];
		for (const value of ['a', 'b', 'c']) {
			refs.push(await jobs.add(ctx, value));
			await jobs.complete(ctx, (await jobs.claim(ctx))[0]!, value);
		}
		await jobs.add(ctx, 'active');
		await expect(jobs.result(ctx, refs[0]!)).rejects.toThrow(queue.QueueItemNotFoundError);
		expect(await jobs.result(ctx, refs[1]!)).toBe('b');
		expect(await jobs.stats()).toMatchObject({ completed: 2, queued: 1 });

		await using brief = text(database, { retention: { duration: { milliseconds: 1 } } }, 'brief');
		const old = await brief.add(ctx, 'old');
		await brief.complete(ctx, (await brief.claim(ctx))[0]!, 'old');
		await pause(5);
		expect(await brief.prune()).toEqual({ deleted: 1, more: false });
		await expect(brief.result(ctx, old)).rejects.toThrow(queue.QueueItemNotFoundError);
	});

	test('inspects in pages and binds the cursor to its queue', async (database, ctx) => {
		await using jobs = text(database);
		await using other = text(database, {}, 'other');
		for (const value of ['a', 'b', 'c']) await jobs.add(ctx, value);
		const first = await jobs.inspect({ limit: 2, maximumScanned: 2 });
		await jobs.add(ctx, 'after the first page');
		expect(first.entries.length).toBe(2);
		const last = await jobs.inspect({ limit: 2, maximumScanned: 2, cursor: first.cursor! });
		expect(last.entries.length).toBe(1);
		expect(last.cursor).toBeUndefined();
		await expect(other.inspect({ limit: 2, maximumScanned: 2, cursor: first.cursor! })).rejects.toThrow('cursor');
	});

	test('refuses a host with another contract or other limits', async (database, ctx) => {
		await using jobs = text(database);
		await jobs.add(ctx, 'work');
		await using changed = text(database, { contract: 'v2' });
		await expect(changed.stats()).rejects.toThrow(sqlite.PolicyConflictError);
		await using smaller = text(database, { capacity: 5 });
		await expect(smaller.claim(ctx)).rejects.toThrow(sqlite.PolicyConflictError);
	});

	test('refuses a payload that is too large, and more waits than the limit', async (database, ctx) => {
		await using jobs = text(database, { maximumBytes: 8, maximumWaiters: 1 });
		await expect(jobs.add(ctx, 'much too long')).rejects.toThrow('maximumBytes');
		const ref = await jobs.add(ctx, 'short');
		const result = jobs.result(ctx, ref);
		await pause(10);
		await expect(jobs.claim(ctx, { wait: true })).rejects.toThrow(queue.QueueCapacityError);
		await jobs.complete(ctx, (await jobs.claim(ctx))[0]!, 'ok');
		expect(await result).toBe('ok');
	});

	test('gives every claim back when one saved input cannot be decoded', async (database, ctx) => {
		await using jobs = text(database);
		await jobs.add(ctx, 'good');
		await jobs.add(ctx, 'bad');
		await using numbers = sqlite.open({
			database,
			namespace: 'test',
			contract: 'v1',
			input: schema.string({ maxLength: 3 }),
			output: schema.string(),
		});
		await expect(numbers.claim(ctx, { limit: 2 })).rejects.toThrow();
		const claims = await jobs.claim(ctx, { limit: 2 });
		expect(claims.map(({ value, attempt }) => [value, attempt])).toEqual([['good', 1], ['bad', 1]]);
	});

	test('keeps the limits when many callers act at the same time', async (database, ctx) => {
		await using jobs = text(database, { capacity: 5 });
		const added = await Promise.allSettled(Array.from({ length: 12 }, (_, index) => jobs.add(ctx, String(index))));
		expect(added.filter(({ status }) => status === 'fulfilled').length).toBe(5);
		const refs = await Promise.all(Array.from({ length: 4 }, () => jobs.add(ctx, 'x', { key: 'k' }).catch(() => null)));
		expect(refs).toEqual([null, null, null, null]);
		const claims = (await Promise.all(Array.from({ length: 8 }, () => jobs.claim(ctx)))).flat();
		expect(new Set(claims.map(({ itemId }) => itemId)).size).toBe(5);
		expect(claims.length).toBe(5);
		await Promise.all(claims.map((claim) => jobs.complete(ctx, claim, 'done')));
		const same = await Promise.all(Array.from({ length: 4 }, () => jobs.add(ctx, 'x', { key: 'k' })));
		expect(new Set(same.map(({ id }) => id)).size).toBe(1);
	});

	test('waits while another connection holds the lock, and stops when the caller cancels', async (database, ctx) => {
		let locked = true;
		const blocked: Database = {
			prepare(sql) {
				if (locked) throw Object.assign(new Error('database is locked'), { errcode: 5 });
				return database.prepare(sql);
			},
		};
		await using jobs = text(blocked);
		const stop = new AbortController();
		await using child = context.create({ id: 'child', signal: stop.signal });
		const stopped = jobs.add(child, 'never');
		stopped.catch(() => {});
		const saved = jobs.add(ctx, 'work');
		await pause(20);
		stop.abort(new Error('stop'));
		await expect(stopped).rejects.toThrow('stop');
		locked = false;
		await saved;
		expect((await jobs.stats()).queued).toBe(1);
	});

	test('finishes a setup that stopped halfway', async (database) => {
		await database.prepare('DROP TABLE utils_queue_items').run();
		await sqlite.migrate({ database });
		expect(await database.prepare('SELECT count(*) AS count FROM utils_queue_items').all()).toMatchObject([{
			count: 0,
		}]);
	});

	test('migrates again without a change, and refuses an unknown revision', async (database, ctx) => {
		await using jobs = text(database);
		await jobs.add(ctx, 'work');
		await sqlite.migrate({ database });
		expect((await jobs.stats()).queued).toBe(1);
		await database.prepare('UPDATE utils_queue_version SET revision = 99').run();
		await expect(sqlite.migrate({ database })).rejects.toThrow('revision');
	});
}
