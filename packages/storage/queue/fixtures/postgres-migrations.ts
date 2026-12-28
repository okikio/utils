import { describe, it } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import postgresjs from 'postgres';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import { QueueCapacityError, QueueItemNotFoundError, StaleClaimError } from '@okikio/scheduler/queue';
import * as adapter from '../postgres.ts';
import { database, fixture, gate, namespaces, transactions, until, url, within } from './postgres-fixture.ts';

/** Register the postgres migrations cases in the parent suite. */
export function registerCases() {
	describe('schema migrations', () => {
		it('migrates idempotently and rejects future schema revisions', async () => {
			await Promise.all([adapter.migrate({ database }), adapter.migrate({ database })]);
			await database.unsafe('update utils_queue.version set revision=999 where id');
			try {
				await rejects(adapter.migrate({ database }), /Unsupported/);
			} finally {
				await database.unsafe('update utils_queue.version set revision=2 where id');
			}
		});

		it('upgrades an actual revision-one schema under the migration lock', async () => {
			await database.unsafe('alter table utils_queue.items drop column redriven_from');
			await database.unsafe('drop index utils_queue.queue_inspection');
			await database.unsafe('update utils_queue.version set revision=1 where id');
			await Promise.all([adapter.migrate({ database }), adapter.migrate({ database })]);
			strictEqual((await database.unsafe('select revision from utils_queue.version where id'))[0]!.revision, 2);
			await database.unsafe('select redriven_from from utils_queue.items limit 0');
		});
	});

	describe('admission and host fencing', () => {
		it('deduplicates concurrent admission and enforces a shared active limit', async () => {
			const { first, second } = fixture({ capacity: 1 });
			await using a = first;
			await using b = second;
			await using ctx = context.create({ id: 'queue-test' });
			const refs = await Promise.all([a.add(ctx, 'one', { key: 'same' }), b.add(ctx, 'ignored', { key: 'same' })]);
			deepStrictEqual(refs[0], refs[1]);
			await rejects(b.add(ctx, 'full'), QueueCapacityError);
			const [claim] = await b.claim(ctx);
			await a.complete(ctx, claim!, 'done');
			strictEqual(await b.result(ctx, refs[0]!), 'done');
			await a.add(ctx, 'next');
		});

		it('emits added only for a new item, including when independent hosts reuse a key', async () => {
			const { first, second } = fixture();
			await using a = first;
			await using b = second;
			await using ctx = context.create({ id: 'queue-admission-events' });
			const added: string[] = [];
			using _first = a.events.subscribe((event) => {
				if (event.type === 'added') added.push(event.itemId);
			});
			using _second = b.events.subscribe((event) => {
				if (event.type === 'added') added.push(event.itemId);
			});
			const ref = await a.add(ctx, 'first', { key: 'same-work' });
			const duplicates = await Promise.all([
				a.add(ctx, 'ignored', { key: 'same-work' }),
				b.add(ctx, 'also ignored', { key: 'same-work' }),
			]);
			deepStrictEqual(duplicates, [ref, ref]);
			deepStrictEqual(added, [ref.id]);
		});

		it('claims each row once across independent hosts and fences expired owners', async () => {
			const { first, second, namespace } = fixture();
			await using a = first;
			await using b = second;
			await using ctx = context.create({ id: 'parent' });
			await Promise.all(Array.from({ length: 40 }, (_, index) => a.add(ctx, String(index))));
			const [left, right] = await Promise.all([
				a.claim(ctx, { owner: 'left', limit: 25 }),
				b.claim(ctx, { owner: 'right', limit: 25 }),
			]);
			const all = [...left, ...right];
			strictEqual(all.length, 40);
			strictEqual(new Set(all.map((x) => x.itemId)).size, 40);
			const stale = all[0]!;
			await database.unsafe(
				"update utils_queue.items set expires=clock_timestamp()-interval '1 second' where namespace=$1 and id=$2",
				[namespace, stale.itemId],
			);
			const [recovered] = await b.claim(ctx, { ref: { id: stale.itemId }, owner: 'replacement' });
			strictEqual(recovered!.attempt, 2);
			await rejects(a.complete(ctx, stale, 'stale'), StaleClaimError);
			await rejects(a.cancel(ctx, stale, 'stale'), StaleClaimError);
			await rejects(a.renew(ctx, stale, { seconds: 1 }), StaleClaimError);
			await b.complete(ctx, recovered!, 'recovered');
			strictEqual(await a.result(ctx, { id: stale.itemId }), 'recovered');
		});

		it('preserves priority, FIFO ties, delayed retry and renewal', { timeout: 10000 }, async () => {
			const { first, namespace } = fixture();
			await using jobs = first;
			await using ctx = context.create({ id: 'queue-test' });
			const one = await jobs.add(ctx, 'one', { priority: 1 });
			await jobs.add(ctx, 'two', { priority: 2 });
			await jobs.add(ctx, 'three', { priority: 2 });
			const claims = await jobs.claim(ctx, { limit: 3 });
			deepStrictEqual(claims.map((x) => x.value), ['two', 'three', 'one']);
			const renewed = await jobs.renew(ctx, claims[2]!, { seconds: 40 });
			ok(renewed.expiresAt.epochMilliseconds > claims[2]!.expiresAt.epochMilliseconds);
			// Check the delay on the database clock. A busy runner can take longer than 20 ms between claims.
			const [before] = await database.unsafe('select clock_timestamp()::text as started');
			await jobs.retry(ctx, renewed, { delay: { hours: 1 } });
			const [scheduled] = await database.unsafe(
				`select available - interval '1 hour' between $3::timestamptz and clock_timestamp() as delayed
				from utils_queue.items where namespace=$1 and id=$2`,
				[namespace, one.id, before!.started],
			);
			strictEqual(scheduled!.delayed, true);
			deepStrictEqual(await jobs.claim(ctx, { ref: one }), []);

			// Advance only this item so the waiting claim can finish without an hour of wall time.
			const [due] = await database.unsafe(
				`update utils_queue.items set available=clock_timestamp()+interval '20 milliseconds'
				where namespace=$1 and id=$2 returning available`,
				[namespace, one.id],
			);
			const [retry] = await jobs.claim(ctx, { ref: one, wait: true });
			ok(retry!.claimedAt.epochMilliseconds >= (due!.available as Date).getTime());
			strictEqual(retry!.attempt, 2);
		});
	});

	describe('codecs, retention and pool ownership', () => {
		it('uses explicit codecs once per direction and restores decoded output after reopen', async () => {
			const namespace = 'queue-date-' + crypto.randomUUID();
			namespaces.push(namespace);
			let encodes = 0;
			let decodes = 0;
			const DateCodec = codec.define({
				decode: schema.define((value) => {
					if (typeof value !== 'string') schema.reject('Expected text.');
					decodes += 1;
					return new Date(value);
				}),
				encode: schema.define((value) => {
					if (!(value instanceof Date)) schema.reject('Expected a Date.');
					encodes += 1;
					return value.toISOString();
				}),
			});
			const options = { database, namespace, contract: 'date-v1', input: DateCodec, output: DateCodec };
			await using ctx = context.create({ id: 'queue-test' });
			const date = new Date('2026-11-01T00:00:00.000Z');
			const first = adapter.open(options);
			const ref = await first.add(ctx, date);
			await first.close();
			await using reopened = adapter.open(options);
			const [claim] = await reopened.claim(ctx);
			strictEqual(claim!.value.getTime(), date.getTime());
			await reopened.complete(ctx, claim!, date);
			strictEqual((await reopened.result(ctx, ref)).toISOString(), date.toISOString());
			strictEqual(encodes, 2);
			strictEqual(decodes, 2);
		});

		it('rejects policy conflicts and unsupported encoders before accepting work', async () => {
			const { configuration, first } = fixture();
			await using a = first;
			await a.stats();
			await using conflict = adapter.open({ ...configuration, capacity: 2 });
			await rejects(conflict.stats(), adapter.PolicyConflictError);
			const transform = schema.transform(schema.string(), (value) => Number(value));
			strictEqual((await first.stats()).queued, 0);
			await rejects(async () => adapter.open({ ...configuration, input: transform }), TypeError);
		});

		it('bounds encoded bytes and terminal retention without deleting active work', async () => {
			const { first, second, namespace } = fixture({
				maximumBytes: 32,
				retention: { limit: 1, duration: { seconds: 1 } },
			});
			await using a = first;
			await using b = second;
			await using ctx = context.create({ id: 'queue-test' });
			await rejects(a.add(ctx, 'x'.repeat(64)), RangeError);
			const firstRef = await a.add(ctx, 'first', { key: 'old' });
			await a.complete(ctx, (await a.claim(ctx))[0]!, 'done');
			const secondRef = await a.add(ctx, 'second');
			await b.complete(ctx, (await b.claim(ctx))[0]!, 'done2');
			await rejects(a.result(ctx, firstRef), QueueItemNotFoundError);
			const current = await a.add(ctx, 'active', { key: 'old' });
			ok(current.id !== firstRef.id);
			await database.unsafe(
				"update utils_queue.items set finished=clock_timestamp()-interval '2 seconds' where namespace=$1 and id=$2",
				[namespace, secondRef.id],
			);
			deepStrictEqual(await a.prune(), { deleted: 1, more: false });
			strictEqual((await a.stats()).queued, 1);
		});

		it('enforces terminal retention when independent completions overlap before commit', async () => {
			const { first, second, configuration } = fixture({ retention: { limit: 1 } });
			await using producer = first;
			await using reader = second;
			await using ctx = context.create({ id: 'concurrent-retention' });
			const old = await producer.add(ctx, 'old');
			const latest = await producer.add(ctx, 'latest');
			const independent = await producer.add(ctx, 'independent');
			const [oldClaim, latestClaim] = await producer.claim(ctx, { limit: 2 });
			await reader.stats();
			const beforeCommit = gate(), releaseCommit = gate(), peerStarted = gate();
			let peerPid = 0;
			// Both handles still execute the real SQL and transaction protocol. Only the first
			// COMMIT is paused, making its terminal row invisible to the peer's snapshot.
			const firstPool = transactions(database, async (transaction, action) => {
				const value = await action(transaction);
				beforeCommit.release();
				await releaseCommit.promise;
				return value;
			});
			const peerPool = transactions(database, async (transaction, action) => {
				peerPid = (await transaction.unsafe('select pg_backend_pid() as pid'))[0]!.pid;
				peerStarted.release();
				return await action(transaction);
			});
			await using a = adapter.open({ ...configuration, database: firstPool });
			await using b = adapter.open({ ...configuration, database: peerPool });
			await Promise.all([a.stats(), b.stats()]);
			const firstResult = Promise.allSettled([a.complete(ctx, oldClaim!, 'old result')]);
			let peerResult: Promise<PromiseSettledResult<void>[]> | undefined;
			try {
				await within(beforeCommit.promise);
				const [independentClaim] = await within(reader.claim(ctx, { ref: independent }));
				strictEqual(independentClaim!.value, 'independent');
				let peerSettled = false;
				peerResult = Promise.allSettled([b.complete(ctx, latestClaim!, 'latest result')]).then((value) => {
					peerSettled = true;
					return value;
				});
				await within(peerStarted.promise);
				// A correct implementation may serialize terminal transitions. Observe that real
				// database wait rather than requiring both transactions to reach COMMIT together.
				await until(async () =>
					peerSettled || (await database.unsafe(
							"select pid from pg_stat_activity where pid=$1 and wait_event_type='Lock'",
							[peerPid],
						)).length === 1
				);
			} finally {
				releaseCommit.release();
			}
			deepStrictEqual((await firstResult).map((result) => result.status), ['fulfilled']);
			deepStrictEqual((await peerResult!).map((result) => result.status), ['fulfilled']);
			strictEqual((await reader.stats()).completed, 1);
			await rejects(reader.result(ctx, old), QueueItemNotFoundError);
			strictEqual(await reader.result(ctx, latest), 'latest result');
		});

		it('reports skipped terminal rows and finishes retention after external locks are released', async () => {
			const { first, second, namespace } = fixture({ retention: { limit: 1 } });
			await using a = first;
			await using b = second;
			await using ctx = context.create({ id: 'locked-retention' });
			const old = await a.add(ctx, 'old');
			await a.complete(ctx, (await a.claim(ctx))[0]!, 'old result');
			const latest = await a.add(ctx, 'latest');
			const [claim] = await a.claim(ctx);
			const entered = gate(), release = gate();
			const blocker = database.begin(async (transaction) => {
				await transaction.unsafe('select id from utils_queue.items where namespace=$1 and id=$2 for update', [
					namespace,
					old.id,
				]);
				entered.release();
				await release.promise;
			});
			try {
				await within(entered.promise);
				await within(a.complete(ctx, claim!, 'latest result'));
				deepStrictEqual(await within(b.prune()), { deleted: 0, more: true });
				strictEqual((await b.stats()).completed, 2);
			} finally {
				release.release();
				await blocker;
			}
			deepStrictEqual(await b.prune(), { deleted: 1, more: false });
			await rejects(b.result(ctx, old), QueueItemNotFoundError);
			strictEqual(await b.result(ctx, latest), 'latest result');
		});

		it('owns transaction isolation without changing a borrowed pool default', async () => {
			const pool = postgresjs(url!, {
				max: 4,
				connection: { default_transaction_isolation: 'repeatable read' },
				onnotice() {},
			});
			try {
				const levels: string[] = [];
				const inspected = transactions(pool, async (transaction, action) => {
					levels.push((await transaction.unsafe('show transaction_isolation'))[0]!.transaction_isolation);
					return await action(transaction);
				});
				await adapter.migrate({ database: inspected });
				const { first, second, configuration } = fixture();
				await first.close();
				await second.close();
				await using jobs = adapter.open({ ...configuration, database: inspected });
				await using ctx = context.create({ id: 'queue-isolation' });
				const ref = await jobs.add(ctx, 'work');
				const [claim] = await jobs.claim(ctx);
				await jobs.complete(ctx, claim!, 'done');
				await jobs.prune();
				strictEqual(await jobs.result(ctx, ref), 'done');
				deepStrictEqual(levels, Array(5).fill('read committed'));
				strictEqual(
					(await pool.unsafe('show default_transaction_isolation'))[0]!.default_transaction_isolation,
					'repeatable read',
				);
			} finally {
				await pool.end({ timeout: 2 });
			}
		});
	});
}
