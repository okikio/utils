/** Recover utility state after a real primary crash and synchronous standby promotion. @module */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { describe, it } from 'node:test';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { expect } from '@std/expect';
import { PostgreSqlContainer } from '@testcontainers/postgresql';
import { GenericContainer, Network, Wait } from 'testcontainers';
import type { StartedTestContainer } from 'testcontainers';
import postgresjs from 'postgres';
import type { Sql } from 'postgres';
import * as context from '@okikio/context';
import * as state from '@okikio/context/state';
import * as schema from '@okikio/schema';
import * as snapshots from '@okikio/storage/state/postgres';
import * as queues from '@okikio/storage/queue/postgres';
import { StaleClaimError } from '@okikio/scheduler/queue';
import * as workflow from '@okikio/workflow';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as resource from '@okikio/capability/resource';
import * as workflows from '@okikio/storage/workflow/postgres';
import * as actors from '@okikio/workflow/actors';
import * as actorStorage from '@okikio/storage/actors/postgres';
import * as outbox from '@okikio/storage/outbox/postgres';
import * as relay from '@okikio/storage/outbox/effect';
import * as effects from '@okikio/capability/effect';
import { Note, NotedCounter, prepare, receiver } from '../scenarios/actors/effects.ts';
import { evidence, until } from '../fixtures/evidence.ts';
import * as images from '../../fixtures/images.ts';

import { stagePacking } from '../fixtures/packing.ts';

const command = promisify(execFile);
const Local = engine.define({ id: 'failover.local' });
const Store = resource.define<workflows.Store>()({
	id: 'failover.store',
	description: 'Borrow guarded SQL receipt writes.',
});
const SaveNote = activity.define({
	id: 'failover.note',
	version: '1',
	input: schema.object({ id: schema.string(), title: schema.string() }),
	result: schema.object({ id: schema.string() }),
	placement: engine.require(Local),
	resources: [Store],
});
const Policy = workflow.PolicySchema.parse({
	id: 'failover.policy',
	version: '1',
	limits: {
		inputBytes: 4096,
		resultBytes: 4096,
		historyBytes: 16384,
		pendingRoots: 4,
		reservedSuccessors: 0,
		pendingChildren: 0,
		pendingFinalizers: 0,
	},
	claims: { leaseMs: 5000, renewEveryMs: 500, recoverEveryMs: 100 },
	activities: [{
		definition: SaveNote,
		maxAttempts: 3,
		deadlineMs: 20000,
		retry: 'transient',
		delay: { initialMs: 50, maximumMs: 500 },
		recovery: 'retry',
		requires: ['postgres.transactions', 'postgres.receipts'],
	}],
	workflows: [],
	successors: [],
	finalizers: [],
	retention: { dedupeMs: 60000, resultsMs: 60000, auditMs: 60000 },
});

/** Reconstruction starts a real worker; a prior receipt prevents a second business write. */
async function save(database: Sql, namespace: string, ref: workflow.ReferenceType, expected: string): Promise<void> {
	await using store = workflows.open({ database, namespace, notifications: false });
	const client = workflow.client({ store, policy: Policy });
	const implementation = activity.implement(SaveNote, {
		async run(ctx) {
			const borrowed = await ctx.get(Store);
			const saved = await borrowed.transaction(
				ctx.claim,
				{ key: 'note-v1', input: ctx.input, result: SaveNote.result },
				async (tx, receipt) => {
					const previous = await receipt.get();
					if (previous !== undefined) return previous;
					await tx`insert into failover_notes values (${ctx.input.id},${ctx.input.title})`;
					return await receipt.save({ id: ctx.input.id });
				},
			);
			return saved.value;
		},
	});
	await using owner = context.create({ id: 'failover-worker' });
	await using resources = resource.create(
		resource.implementations(resource.implement(Store, { create: () => store })),
		{ ctx: owner, host: {} },
	);
	await using worker = await workflow.serve({
		store,
		resources,
		engine: Local,
		policies: [Policy],
		activities: [implementation],
		workflows: [],
		hostId: crypto.randomUUID(),
		shutdown: new AbortController().signal,
		pollIntervalMs: 25,
		capacity: { activations: 1, activities: 1, finalizers: 1, control: 1 },
	});
	expect((await client.wait(SaveNote, ref, { signal: AbortSignal.timeout(15000) })).id).toBe(expected);
	await worker.drain();
}

describe('PostgreSQL physical failover checks', { timeout: 180000, concurrency: false }, () => {
	it('preserves durable work, rejects a stale actor route, and replays an accepted effect after promotion', async () => {
		const receipt = await evidence('postgres-failover');
		const driver: unknown = JSON.parse(
			await readFile(new URL('../package.json', import.meta.resolve('postgres')), 'utf8'),
		);
		if (driver === null || typeof driver !== 'object' || !('version' in driver) || typeof driver.version !== 'string') {
			throw new Error('Cannot record the installed Postgres.js version.');
		}
		const network = await new Network().start();
		const owned: StartedTestContainer[] = [];
		const pools: Sql[] = [];
		const logs: Record<string, string> = {};
		const resume = Promise.withResolvers<void>();
		const callbackDone = Promise.withResolvers<void>();
		async function capture(name: string, container: StartedTestContainer): Promise<void> {
			owned.push(container);
			logs[name] = '';
			(await container.logs()).on('data', (chunk) => {
				logs[name] += String(chunk);
			});
		}
		try {
			await using regional = new AsyncDisposableStack();
			const primary = await new PostgreSqlContainer(images.Postgres)
				.withNetwork(network).withNetworkAliases('primary').withDatabase('test')
				.withUsername('fixture').withPassword('fixture')
				.withCommand(['postgres', '-c', 'wal_level=replica', '-c', 'max_wal_senders=5'])
				.start();
			await capture('primary', primary);
			const allow = await primary.exec([
				'sh',
				'-c',
				'echo "host replication fixture all scram-sha-256" >> "$PGDATA/pg_hba.conf"',
			]);
			expect(allow.exitCode).toBe(0);
			const direct = postgresjs(primary.getConnectionUri(), { max: 2, connect_timeout: 2, onnotice() {} });
			pools.push(direct);
			await direct`select pg_reload_conf()`;
			const replica = await new GenericContainer(images.Postgres).withNetwork(network)
				.withNetworkAliases('standby').withUser('postgres').withEnvironment({ PGPASSWORD: 'fixture' })
				.withCommand([
					'sh',
					'-c',
					'pg_basebackup -h primary -U fixture -D /tmp/standby -R -X stream -d "application_name=test" && exec postgres -D /tmp/standby -c listen_addresses=*',
				])
				.withExposedPorts(5432).withWaitStrategy(
					Wait.forLogMessage('database system is ready to accept read-only connections'),
				).start();
			await capture('standby', replica);
			const standby = postgresjs({
				host: replica.getHost(),
				port: replica.getMappedPort(5432),
				database: 'test',
				username: 'fixture',
				password: 'fixture',
				max: 2,
				connect_timeout: 2,
				onnotice() {},
			});
			pools.push(standby);
			await until(
				async () =>
					(await direct`select sync_state from pg_stat_replication where application_name='test'`).length ===
						1,
				'physical standby streams from this primary',
			);
			await direct.unsafe("alter system set synchronous_standby_names = 'test'");
			await direct.unsafe("alter system set synchronous_commit = 'remote_apply'");
			await direct`select pg_reload_conf()`;
			await until(
				async () => (await direct`select sync_state from pg_stat_replication`)[0]?.sync_state === 'sync',
				'standby acknowledges applied commits',
			);
			const database = postgresjs(
				`postgres://fixture:fixture@${primary.getHost()}:${primary.getMappedPort(5432)},${replica.getHost()}:${
					replica.getMappedPort(5432)
				}/test`,
				{
					max: 1,
					connect_timeout: 2,
					target_session_attrs: 'primary',
					onnotice() {},
					connection: { statement_timeout: 10000, lock_timeout: 2000 },
				},
			);
			pools.push(database);
			await snapshots.migrate({ database });
			await queues.migrate({ database });
			await workflows.migrate({ database });
			await actorStorage.migrate({ database });
			await outbox.migrate({ database });
			const sinkContainer = await new PostgreSqlContainer(images.Postgres).withDatabase('sink').start();
			await capture('effect-sink', sinkContainer);
			const sink = postgresjs(sinkContainer.getConnectionUri(), { max: 2, onnotice() {} });
			pools.push(sink);
			await prepare(sink);
			await database`create table failover_notes (id text, title text)`;
			await database`create table failover_uncommitted (id text)`;
			const namespace = crypto.randomUUID();
			await using ctx = context.create({ id: 'failover', signal: AbortSignal.timeout(60000) });
			const actorStore = actorStorage.open({ database, outbox: { namespace } });
			const actor = actors.open(NotedCounter, { store: actorStore, scope: namespace, id: 'counter' });
			const staleActor = actors.open(NotedCounter, {
				store: actorStorage.open({ database: direct, outbox: { namespace } }),
				scope: namespace,
				id: 'counter',
			});
			const box = outbox.open({ database, namespace });
			const staleBox = outbox.open({ database: direct, namespace });
			const accept = receiver(sink, namespace);
			const actorFirst = await actor.submit({ by: 7 }, { key: 'accepted' });
			expect(await actors.step(NotedCounter, { store: actorStore, scope: namespace })).toEqual({
				type: 'committed',
				ticket: actorFirst,
			});
			const actorPending = await actor.submit({ by: 2 }, { key: 'queued' });
			await using cell = await state.open({
				store: snapshots.open({ database, namespace, key: 'cursor' }),
				contract: 'cursor.v1',
				value: schema.object({ cursor: schema.number() }),
				initial: () => ({ cursor: 1 }),
			});
			await cell.update(() => ({ cursor: 2 }));
			const queueOptions = {
				database,
				namespace,
				contract: 'notes.v1',
				input: schema.string(),
				output: schema.string(),
				pollMilliseconds: 25,
			};
			await using queue = queues.open(queueOptions);
			const queued = await queue.add(ctx, 'saved before failover', { key: 'same-command' });
			const oldClaim = (await queue.claim(ctx, { duration: { seconds: 1 }, owner: 'old-primary-owner' }))[0]!;
			await using admission = workflows.open({ database, namespace, notifications: false });
			const client = workflow.client({ store: admission, policy: Policy });
			const firstInput = { id: 'acknowledged', title: 'Saved before primary loss' };
			const first = await client.submit(SaveNote, firstInput, { scope: 'account', key: firstInput.id });
			await save(database, namespace, first, firstInput.id);
			const pendingInput = { id: 'pending', title: 'Accepted before primary loss' };
			const pending = await client.submit(SaveNote, pendingInput, { scope: 'account', key: pendingInput.id });
			const replication = await direct`select application_name,sync_state,replay_lsn::text from pg_stat_replication`;
			expect(replication[0]?.sync_state).toBe('sync');
			expect((await standby`select count(*)::integer as count from utils_workflow.receipts`)[0]!.count).toBe(1);
			const actorClaim = (await actorStore.take({
				scope: namespace,
				kind: NotedCounter.kind,
				version: NotedCounter.version,
			}, 3000))!;
			expect(actorClaim.ticket).toEqual(actorPending);
			const claimedEffect = (await box.claim({ leaseMs: 3000 }))[0]!;
			// The independent receiver commits before the primary loses the opportunity to acknowledge delivery.
			await accept.accept(ctx, await effects.decode(claimedEffect, [Note]));
			expect(await box.inspect(Note.id, claimedEffect.key)).toBe('leased');
			const replicatedActor = actors.open(NotedCounter, {
				store: actorStorage.open({ database: standby }),
				scope: namespace,
				id: 'counter',
			});
			expect(await replicatedActor.status(actorFirst)).toEqual({ type: 'committed', reply: 7 });
			expect(await replicatedActor.status(actorPending)).toEqual({ type: 'pending' });
			// Keep the transaction callback alive after its connection dies. Its SQL must
			// never escape into a later transaction, even when application work resumes.
			let entered = false;
			let interruptedQueries: PromiseSettledResult<unknown>[] = [];
			let lateQuery: PromiseSettledResult<unknown> | undefined;
			const interrupted = database.begin(async (tx) => {
				try {
					await tx`insert into failover_uncommitted values ('never-committed')`;
					const queries = Promise.allSettled([tx`select pg_sleep(30)`, tx`select 42`]);
					entered = true;
					interruptedQueries = await queries;
					await resume.promise;
					[lateQuery] = await Promise.allSettled([
						tx`insert into failover_uncommitted values ('stale-callback')`,
					]);
				} finally {
					callbackDone.resolve();
				}
			}).then(
				() => ({ status: 'committed' as const, error: '' }),
				(error: unknown) => ({ status: 'rejected' as const, error: String(error) }),
			);
			await until(async () => entered, 'same-process transaction has an uncommitted write and queued queries');
			await until(
				async () =>
					(await direct`select pid from pg_stat_activity where query='select pg_sleep(30)' and state='active'`)
						.length === 1,
				'the interrupted query is running on the real primary',
			);
			const promotedUrl = new URL(primary.getConnectionUri());
			promotedUrl.hostname = replica.getHost();
			promotedUrl.port = String(replica.getMappedPort(5432));
			const planned = process.env.PACKING_PLANNED_CUTOVER === '1';
			const order = await stagePacking(regional, primary.getConnectionUri(), promotedUrl.href, {
				artifactEndpoint: process.env.PACKING_IPFS_RPC,
				linkDelayMs: Number(process.env.PACKING_ROUTE_DELAY_MS ?? 12),
				planned,
			});
			const started = performance.now();
			if (planned) {
				const lsn = (await direct`select pg_current_wal_flush_lsn()::text as lsn`)[0]?.lsn;
				expect(typeof lsn).toBe('string');
				await until(
					async () => (await standby`select pg_last_wal_replay_lsn() >= ${lsn}::pg_lsn as caught`)[0]?.caught,
					'standby applied the last observed WAL before retiring the writer',
				);
			}
			// Observe the old writer exit before promoting. SIGINT requests PostgreSQL fast shutdown.
			await command('docker', ['kill', `--signal=${planned ? 'INT' : 'KILL'}`, primary.getId()]);
			await command('docker', ['wait', primary.getId()], { timeout: 10_000 });
			const writerStoppedMs = performance.now() - started;
			await expect(direct`select 1`).rejects.toThrow();
			const promoted = await replica.exec(['pg_ctl', '-D', '/tmp/standby', '-w', 'promote']);
			expect(promoted.exitCode).toBe(0);
			await until(
				async () => (await standby`select pg_is_in_recovery() as recovery`)[0]?.recovery === false,
				'standby becomes writable',
			);
			// The new single writer has no standby. Without removing the inherited
			// synchronous target, future commits would wait for a replica that does not exist.
			await standby.unsafe("alter system set synchronous_standby_names = ''");
			await standby`select pg_reload_conf()`;
			await receipt.save('regional-order.json', await order.resume());
			const interruption = await interrupted;
			expect(interruption.status).toBe('rejected');
			expect(interruption.error).toMatch(
				/CONNECTION_CLOSED|CONNECTION_ENDED|CONNECTION_DESTROYED|terminating connection due to administrator command/,
			);
			await until(
				async () => (await database`select pg_is_in_recovery() as recovery`)[0]?.recovery === false,
				'same multi-host pool reconnects to promoted writer',
			);
			const writerReconnectedMs = performance.now() - started;
			await expect(staleActor.submit({ by: 999 }, { key: 'stale-route' })).rejects.toMatchObject({
				code: 'ECONNREFUSED',
			});
			await expect(staleBox.complete(claimedEffect)).rejects.toThrow();
			const staleRoutesRejectedMs = performance.now() - started;
			// A fresh transaction must retain its identity when the old callback returns.
			await database.begin(async (tx) => {
				const before = (await tx`select txid_current()::text as id`)[0]!.id;
				resume.resolve();
				await callbackDone.promise;
				await new Promise((resolve) => setImmediate(resolve));
				expect((await tx`select txid_current()::text as id`)[0]!.id).toBe(before);
			});
			expect(interruptedQueries.map((query) => query.status)).toEqual(['rejected', 'rejected']);
			expect(lateQuery?.status).toBe('rejected');
			expect(await database`select * from failover_uncommitted`).toHaveLength(0);
			expect(await actor.submit({ by: 7 }, { key: 'accepted' })).toEqual(actorFirst);
			expect(await actor.status(actorFirst)).toEqual({ type: 'committed', reply: 7 });
			expect(await actor.status(actorPending)).toEqual({ type: 'pending' });
			await until(
				async () => (await relay.dispatch(ctx, box, [accept])).accepted === 1,
				'promoted relay replays effect',
			);
			expect(await box.inspect(Note.id, claimedEffect.key)).toBe('complete');
			expect((await box.list()).entries[0]!.attempt).toBe(2);
			await expect(box.complete(claimedEffect)).rejects.toMatchObject({ code: 'stale' });
			expect(await sink`select value from actor_effect_notes where namespace = ${namespace}`).toEqual([{ value: 7 }]);
			const effectReplayedMs = performance.now() - started;
			await until(async () => {
				const turn = await actors.step(NotedCounter, { store: actorStore, scope: namespace });
				if (turn.type === 'idle') return false;
				expect(turn).toEqual({ type: 'committed', ticket: actorPending });
				return true;
			}, 'promoted worker commits the same head');
			const actorCommittedMs = performance.now() - started;
			expect(await actorStore.finish(actorClaim, { state: 999, reply: 999 })).toBe(false);
			expect(await actor.status(actorPending)).toEqual({ type: 'committed', reply: 9 });
			expect(await relay.dispatch(ctx, box, [accept])).toEqual({ accepted: 1, retried: 0 });
			const sinkRows = await sink`select value from actor_effect_notes where namespace = ${namespace} order by value`;
			expect(sinkRows).toEqual([{ value: 7 }, { value: 9 }]);
			expect(await database`select key from utils_actors.messages where scope = ${namespace} order by sequence`)
				.toEqual([{ key: 'accepted' }, { key: 'queued' }]);
			await using reopened = await state.open({
				store: snapshots.open({ database, namespace, key: 'cursor' }),
				contract: 'cursor.v1',
				value: schema.object({ cursor: schema.number() }),
			});
			expect(reopened.reader.get()).toEqual({ cursor: 2 });
			await reopened.update(() => ({ cursor: 3 }));
			await using replacement = queues.open(queueOptions);
			expect(await replacement.add(ctx, 'ignored duplicate', { key: 'same-command' })).toEqual(queued);
			const newClaim = (await replacement.claim(ctx, { ref: queued, owner: 'promoted-owner', wait: true }))[0]!;
			expect(newClaim.attempt).toBe(2);
			await expect(queue.complete(ctx, oldClaim, 'stale')).rejects.toBeInstanceOf(StaleClaimError);
			await replacement.complete(ctx, newClaim, 'recovered');
			expect(await queue.result(ctx, queued)).toBe('recovered');
			expect((await client.submit(SaveNote, firstInput, { scope: 'account', key: firstInput.id })).id).toBe(first.id);
			await save(database, namespace, first, firstInput.id);
			await save(database, namespace, pending, pendingInput.id);
			expect(await database`select * from failover_notes order by id`).toEqual([firstInput, pendingInput]);
			expect((await database`select count(*)::integer as count from utils_workflow.receipts`)[0]!.count).toBe(2);
			await receipt.save('result.json', {
				image: images.Postgres,
				replication,
				recoveryMs: performance.now() - started,
				planned,
				writerStoppedMs,
				interruption,
				queued: interruptedQueries.map((query) => query.status),
				driver: driver.version,
				runtime: process.versions,
				lateQuery: lateQuery?.status,
				processId: process.pid,
				notes: await database`select * from failover_notes order by id`,
				queue: await queue.result(ctx, queued),
				cursor: reopened.reader.get(),
				first,
				pending,
				actor: {
					first: actorFirst,
					pending: actorPending,
					writerReconnectedMs,
					staleRoutesRejectedMs,
					effectReplayedMs,
					actorCommittedMs,
					effectKey: claimedEffect.key,
					sinkRows,
					acknowledgedActorTickets: 2,
					acknowledgedActorTicketsLost: 0,
				},
			});
			const dump = await replica.exec(['pg_dump', '-U', 'fixture', '-d', 'test']);
			expect(dump.exitCode).toBe(0);
			await receipt.save('promoted.sql', dump.output);
		} finally {
			resume.resolve();
			await Promise.all(pools.map((pool) => pool.end({ timeout: 2 })));
			for (const [name, log] of Object.entries(logs)) await receipt.save(`${name}.log`, log);
			for (const container of owned.reverse()) await container.stop({ timeout: 0 });
			await network.stop();
		}
	});
});
