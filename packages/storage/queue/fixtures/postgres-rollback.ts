import { env } from 'node:process';
import { describe, it } from 'node:test';
import { deepStrictEqual, ok, rejects, strictEqual } from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import { QueueCapacityError, QueueClosedError, StaleClaimError } from '@okikio/scheduler/queue';
import * as adapter from '../postgres.ts';
import { database, fixture, gate, until, url, within } from './postgres-fixture.ts';

/** Register the postgres rollback cases in the parent suite. */
export function registerCases() {
	describe('cancellation and transaction rollback', () => {
		it('counts delayed work as queued before it is due', async () => {
			const { first } = fixture();
			await using queue = first;
			await using ctx = context.create({ id: 'delayed-work' });
			await queue.add(ctx, 'due');
			await queue.add(ctx, 'later', { availableAt: ctx.clock.now().add({ hours: 1 }) });
			strictEqual((await queue.stats()).queued, 2);
			const claims = await queue.claim(ctx, { limit: 2 });
			deepStrictEqual(claims.map(({ value }) => value), ['due']);
			const { queued, claimed } = await queue.stats();
			deepStrictEqual({ queued, claimed }, { queued: 1, claimed: 1 });
		});

		it('shares the local wait limit across claim and result polling and releases it on cancellation', async () => {
			const { first, second } = fixture({ maximumWaiters: 1 });
			await using queue = first;
			await using replacement = second;
			await using owner = context.create({ id: 'queue-owner' });
			const ref = await queue.add(owner, 'saved');
			const stop = new AbortController();
			await using caller = context.create({ id: 'waiting-caller', signal: stop.signal });
			const waiting = queue.result(caller, ref);
			const cancelled = rejects(waiting, /caller stopped/);
			try {
				// Observe admission before attempting another waiter; a pending result consumes the only slot.
				await until(async () => (await queue.stats()).waitingResults === 1);
				await rejects(queue.claim(owner, { wait: true }), QueueCapacityError);
			} finally {
				stop.abort(new Error('caller stopped'));
				await cancelled;
			}

			const [claim] = await queue.claim(owner, { wait: true, ref });
			ok(claim);
			await queue.complete(owner, claim, 'done');
			strictEqual(await replacement.result(owner, ref), 'done');
		});

		it('cancels local waits and closes only the view, preserving the borrowed pool and persisted work', async () => {
			const { first, second } = fixture();
			const controller = new AbortController();
			await using a = first;
			await using b = second;
			await using ctx = context.create({ id: 'queue-wait', signal: controller.signal });
			const waiting = a.claim(ctx, { wait: true });
			controller.abort(new Error('stop waiting'));
			await rejects(waiting, /stop waiting/);
			await using next = context.create({ id: 'queue-test' });
			const ref = await a.add(next, 'saved');
			const blocked = a.result(next, ref);
			await a.close('view closed');
			await rejects(blocked, QueueClosedError);
			const [claim] = await b.claim(next);
			await b.complete(next, claim!, 'saved-done');
			strictEqual(await b.result(next, ref), 'saved-done');
			strictEqual((await database.unsafe('select 1 as alive'))[0]!.alive, 1);
		});

		it('cancels independent namespace initialization requests and joins close while registration is blocked', async () => {
			const { first, second, namespace, configuration } = fixture();
			await using a = first;
			await using b = second;
			const entered = gate(), release = gate();
			let blockerPid = 0;
			const blocker = database.begin(async (transaction) => {
				blockerPid = (await transaction.unsafe('select pg_backend_pid() as pid'))[0]!.pid;
				await transaction.unsafe(
					'insert into utils_queue.policies(namespace,contract,capacity,retained,ttl) values($1,$2,10000,10000,86400000)',
					[namespace, configuration.contract],
				);
				entered.release();
				await release.promise;
			});
			await entered.promise;
			const controller = new AbortController(), reason = new Error('cancel only this initializer');
			await using cancelled = context.create({ id: 'cancelled-initializer', signal: controller.signal });
			await using remaining = context.create({ id: 'remaining-initializer' });
			const firstResult = Promise.allSettled([a.add(cancelled, 'first')]);
			const secondResult = Promise.allSettled([a.add(remaining, 'second')]);
			try {
				await until(async () =>
					(await database.unsafe('select pid from pg_stat_activity where $1::integer = any(pg_blocking_pids(pid))', [
						blockerPid,
					])).length === 2
				);
				controller.abort(reason);
				const [failed] = await within(firstResult);
				strictEqual(failed!.status, 'rejected');
				if (failed!.status === 'rejected') strictEqual(failed.reason, reason);
				// The other caller still owns its independent initialization query.
				strictEqual(
					(await database.unsafe('select pid from pg_stat_activity where $1::integer = any(pg_blocking_pids(pid))', [
						blockerPid,
					])).length,
					1,
				);
				await within(a.close());
				const [closed] = await within(secondResult);
				strictEqual(closed!.status, 'rejected');
				if (closed!.status === 'rejected') ok(closed.reason instanceof QueueClosedError);
			} finally {
				release.release();
				await blocker;
			}
			await b.add(remaining, 'still usable');
			strictEqual((await b.stats()).queued, 1);
		});

		it('rolls back claims when cancellation or close occurs during an awaited decoder', async () => {
			for (const cancellation of ['signal', 'close'] as const) {
				const { configuration, first, second } = fixture();
				await first.close();
				await second.close();
				const entered = gate(), release = gate();
				const input = codec.define({
					encode: schema.string(),
					decode: schema.defineAsync(async (value) => {
						entered.release();
						await release.promise;
						return schema.string().parse(value);
					}),
				});
				await using jobs = adapter.open({ ...configuration, input });
				await using producer = context.create({ id: 'decode-producer' });
				const controller = new AbortController(), reason = new Error('decode cancelled');
				await using consumer = context.create({ id: 'decode-consumer', signal: controller.signal });
				const ref = await jobs.add(producer, 'saved');
				const pending = Promise.allSettled([jobs.claim(consumer)]);
				await entered.promise;
				let closing: Promise<void> | undefined;
				try {
					if (cancellation === 'signal') controller.abort(reason);
					else {
						let settled = false;
						closing = jobs.close().then(() => {
							settled = true;
						});
						await Promise.resolve();
						strictEqual(settled, false);
					}
				} finally {
					release.release();
				}
				const [failed] = await pending;
				strictEqual(failed!.status, 'rejected');
				if (failed!.status === 'rejected') {
					if (cancellation === 'signal') strictEqual(failed.reason, reason);
					else ok(failed.reason instanceof QueueClosedError);
				}
				await closing;
				const [row] = await database.unsafe(
					'select state,attempt from utils_queue.items where namespace=$1 and id=$2',
					[
						configuration.namespace,
						ref.id,
					],
				);
				deepStrictEqual(row, { state: 'queued', attempt: 0 });
			}
		});

		it('rolls back a complete claim batch when a later payload decoder rejects', async () => {
			const { configuration, first, second } = fixture();
			await first.close();
			await second.close();
			let decodes = 0;
			const input = codec.define({
				encode: schema.string(),
				decode: schema.define((value) => {
					if (++decodes === 2) schema.reject('Second payload rejected.');
					return schema.string().parse(value);
				}),
			});
			await using jobs = adapter.open({ ...configuration, input });
			await using ctx = context.create({ id: 'batch-decode' });
			await jobs.add(ctx, 'first');
			await jobs.add(ctx, 'second');
			await rejects(jobs.claim(ctx, { limit: 2 }), schema.SchemaValidationError);
			const rows = await database.unsafe(
				'select state,attempt from utils_queue.items where namespace=$1 order by sequence',
				[configuration.namespace],
			);
			deepStrictEqual([...rows], [{ state: 'queued', attempt: 0 }, { state: 'queued', attempt: 0 }]);
		});

		it('rolls renewal back when the returned payload cannot be decoded', async () => {
			const { configuration, first, second } = fixture();
			await first.close();
			await second.close();
			let decodes = 0;
			const input = codec.define({
				encode: schema.string(),
				decode: schema.define((value) => {
					if (++decodes === 2) schema.reject('Renewal payload rejected.');
					return schema.string().parse(value);
				}),
			});
			await using jobs = adapter.open({ ...configuration, input });
			await using ctx = context.create({ id: 'renew-decode' });
			const ref = await jobs.add(ctx, 'saved');
			const [claim] = await jobs.claim(ctx, { duration: { seconds: 10 } });
			await rejects(jobs.renew(ctx, claim!, { seconds: 30 }), schema.SchemaValidationError);
			const [row] = await database.unsafe('select expires from utils_queue.items where namespace=$1 and id=$2', [
				configuration.namespace,
				ref.id,
			]);
			strictEqual((row!.expires as Date).getTime(), claim!.expiresAt.epochMilliseconds);
			const renewed = await jobs.renew(ctx, claim!, { seconds: 30 });
			await jobs.complete(ctx, renewed, 'done');
			strictEqual(await jobs.result(ctx, ref), 'done');
		});
	});

	describe('expiry, process recovery and inspection', () => {
		it('checks lease expiry after a competing row lock is released for every claim mutation', async () => {
			for (const mutation of ['complete', 'retry', 'renew', 'cancel'] as const) {
				const { first, second, namespace } = fixture();
				await using jobs = first;
				await using peer = second;
				await using ctx = context.create({ id: 'expiry-after-lock' });
				const ref = await jobs.add(ctx, 'saved');
				const [claim] = await jobs.claim(ctx, { duration: { milliseconds: 350 } });
				const entered = gate(), release = gate();
				let blockerPid = 0;
				const blocker = database.begin(async (transaction) => {
					blockerPid = (await transaction.unsafe('select pg_backend_pid() as pid'))[0]!.pid;
					await transaction.unsafe('select id from utils_queue.items where namespace=$1 and id=$2 for update', [
						namespace,
						ref.id,
					]);
					entered.release();
					await release.promise;
				});
				await entered.promise;
				let request: Promise<unknown>;
				if (mutation === 'complete') request = jobs.complete(ctx, claim!, 'late');
				else if (mutation === 'retry') request = jobs.retry(ctx, claim!);
				else if (mutation === 'renew') request = jobs.renew(ctx, claim!, { seconds: 30 });
				else request = jobs.cancel(ctx, claim!, 'late');
				const pending = Promise.allSettled([request]);
				try {
					await until(async () =>
						(await database.unsafe('select pid from pg_stat_activity where $1::integer = any(pg_blocking_pids(pid))', [
							blockerPid,
						])).length > 0
					);
					await until(async () =>
						(await database.unsafe(
							'select expires<=clock_timestamp() as expired from utils_queue.items where namespace=$1 and id=$2',
							[namespace, ref.id],
						))[0]!.expired === true
					);
				} finally {
					release.release();
					await blocker;
				}
				const [failed] = await pending;
				strictEqual(failed!.status, 'rejected', mutation);
				if (failed!.status === 'rejected') ok(failed.reason instanceof StaleClaimError, mutation);
				const [replacement] = await peer.claim(ctx, { ref });
				strictEqual(replacement!.attempt, 2);
			}
		});

		it('recovers a claim after the claiming process is killed', async () => {
			const { first, configuration } = fixture();
			await using jobs = first;
			await using ctx = context.create({ id: 'queue-test' });
			const ref = await jobs.add(ctx, 'crash-survivor');
			const child = spawn(env.UTILS_TEST_NODE ?? 'node', [
				'--import',
				fileURLToPath(import.meta.resolve('@okikio/duration/polyfill')),
				'--import',
				fileURLToPath(import.meta.resolve('@okikio/dispose/polyfill')),
				fileURLToPath(new URL('./claim.ts', import.meta.url)),
				url!,
				configuration.namespace,
			], { stdio: ['ignore', 'pipe', 'pipe'] });
			let stderr = '';
			child.stderr.on('data', (chunk) => {
				stderr += String(chunk);
			});
			const announced = new Promise<void>((resolve, reject) => {
				child.stdout.on('data', (chunk) => {
					if (String(chunk).includes('claimed')) resolve();
				});
				child.once('error', reject);
				child.once('exit', () => reject(new Error('Claiming child exited early: ' + stderr)));
			});
			try {
				await announced;
			} finally {
				child.kill('SIGKILL');
				await once(child, 'exit');
			}
			const [replacement] = await jobs.claim(ctx, { ref, wait: true, duration: { seconds: 30 } });
			strictEqual(replacement!.attempt, 2);
			await jobs.complete(ctx, replacement!, 'recovered');
			strictEqual(await jobs.result(ctx, ref), 'recovered');
		});

		it('inspects bounded metadata pages and deduplicates concurrent redrive across real clients', async () => {
			const { first, second } = fixture();
			await using ctx = context.create({ id: 'queue-redrive-inspection' });
			await using a = first;
			await using b = second;
			const source = await a.add(ctx, 'private-source', { priority: 7 });
			await a.cancel(ctx, source);
			const copies = await Promise.all([
				a.redrive(ctx, source, { key: 'copy' }),
				b.redrive(ctx, source, { key: 'copy' }),
			]);
			strictEqual(copies[0]!.id, copies[1]!.id);
			ok(copies[0]!.id !== source.id);
			const options = { limit: 1, maximumScanned: 1 };
			const page = await a.inspect(options);
			strictEqual(page.entries[0]!.id, source.id);
			ok(page.cursor);
			const continuation = await b.inspect({ ...options, cursor: page.cursor! });
			strictEqual(continuation.entries[0]!.id, copies[0]!.id);
			strictEqual(continuation.entries[0]!.redrivenFrom, source.id);
			strictEqual(continuation.entries[0]!.attempt, 0);
			strictEqual(JSON.stringify(page).includes('private-source'), false);
			const [claim] = await b.claim(ctx);
			strictEqual(claim!.attempt, 1);
			await rejects(a.redrive(ctx, copies[0]!, { key: 'next' }), TypeError);
		});
	});
}
