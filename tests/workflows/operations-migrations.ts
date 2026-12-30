import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { readFile } from 'node:fs/promises';
import { expect } from '@std/expect';
import * as postgres from '@okikio/storage/workflow/postgres';
import { encode, fingerprint, identity } from '@okikio/workflow/execution';
import { Engine } from './scenarios/events.ts';
import { Work } from './scenarios/execution.ts';
import { control, fixture, policy, revisionThree, sql, success, waitFor } from './operations-fixture.ts';

/** Register the operations migrations cases in the parent suite. */
export function registerCases() {
	it('serializes fresh migrations and rejects a future revision before issuing schema DDL', async () => {
		await sql`drop schema if exists utils_workflow cascade`;
		expect(await postgres.planMigrations({ database: sql })).toMatchObject({
			ready: true,
			status: { state: 'uninstalled', target: 10 },
			steps: [{ to: 10, action: 'install' }],
		});
		expect((await sql`select to_regclass('utils_workflow.version') as value`)[0]!.value).toBe(null);
		await Promise.all([postgres.migrate({ database: sql }), postgres.migrate({ database: sql })]);
		expect((await sql`select version from utils_workflow.version where id`)[0]!.version).toBe(10);
		expect(await postgres.planMigrations({ database: sql })).toMatchObject({
			ready: true,
			status: { state: 'current', current: 10 },
			steps: [],
		});
		await sql`update utils_workflow.version set version=999 where id`;
		expect(await postgres.planMigrations({ database: sql })).toMatchObject({
			ready: false,
			status: { state: 'incompatible', current: 999 },
			steps: [],
		});
		await sql`drop trigger runs_change on utils_workflow.runs`;
		try {
			await expect(postgres.migrate({ database: sql })).rejects.toMatchObject({ code: 'schema_version' });
			expect((await sql`select version from utils_workflow.version where id`)[0]!.version).toBe(999);
			expect((await sql`select count(*)::integer as count from pg_trigger where tgname='runs_change'`)[0]!.count).toBe(
				0,
			);
		} finally {
			await sql`drop schema utils_workflow cascade`;
			await postgres.migrate({ database: sql });
		}
	});
	it('requires drained hosts for an upgrade and conservatively backfills legacy completion and history', async () => {
		await sql`drop schema utils_workflow cascade`;
		await sql.unsafe(await readFile(new URL('./fixtures/version-one.sql', import.meta.url), 'utf8'));
		const namespace = crypto.randomUUID(), id = crypto.randomUUID();
		await sql`insert into utils_workflow.hosts(namespace,id,generation,definitions,engine,activations,activities,expires)
 values(${namespace},'legacy',1,'[]'::jsonb,'legacy',1,1,clock_timestamp()+interval '1 minute')`;
		await sql`insert into utils_workflow.runs(namespace,id,scope,key,kind,definition,version,input,fingerprint,policy,policyhash,state,outcome,family,reservation,created)
 values(${namespace},${id},'legacy','legacy','activity',${Work.id},${Work.version},${
			sql.json(encode({ value: 7 }, 1024))
		},'fixture',${sql.json(policy)},'fixture','completed',${
			sql.json(success(7))
		},${id},'{}'::jsonb,clock_timestamp()-interval '1 year')`;
		expect(await postgres.planMigrations({ database: sql })).toMatchObject({
			ready: false,
			status: { state: 'upgrade', current: 1, activeWorkers: true },
			steps: [{ from: 1, to: 10, action: 'upgrade' }],
		});
		await expect(postgres.migrate({ database: sql })).rejects.toMatchObject({ code: 'migration_workers_active' });
		expect((await sql`select version from utils_workflow.version where id`)[0]!.version).toBe(1);
		expect(
			(await sql`select count(*)::integer as count from information_schema.columns where table_schema='utils_workflow' and table_name='runs' and column_name='finished_at'`)[
				0
			]!.count,
		).toBe(0);
		await sql`update utils_workflow.hosts set draining=true where namespace=${namespace}`;
		const before = (await sql`select clock_timestamp() as time`)[0]!.time as Date;
		await postgres.migrate({ database: sql });
		const row =
			(await sql`select created,finished_at,chain_root,chain_index from utils_workflow.runs where namespace=${namespace} and id=${id}`)[
				0
			]!;
		expect((row.finished_at as Date).getTime()).toBeGreaterThanOrEqual(before.getTime());
		expect((row.finished_at as Date).getTime()).toBeGreaterThan((row.created as Date).getTime());
		expect(row.chain_root).toBe(id);
		expect(row.chain_index).toBe(0);
		expect(
			await sql`select sequence,kind,state from utils_workflow.run_events where namespace=${namespace} and run=${id}`,
		).toMatchObject([{ sequence: '1', kind: 'baseline', state: 'completed' }]);
		await using store = postgres.open({ database: sql, namespace });
		expect(await store.prune({ limit: 1000 })).toMatchObject({ deleted: 0 });
	});
	it('rolls back version-two DDL when an incompatible existing relation aborts the upgrade', async () => {
		await sql`drop schema utils_workflow cascade`;
		await sql.unsafe(await readFile(new URL('./fixtures/version-one.sql', import.meta.url), 'utf8'));
		// A real DDL conflict after the column changes exercises rollback of the complete migration transaction.
		await sql`create table utils_workflow.run_events(obstruction text)`;
		try {
			await expect(postgres.migrate({ database: sql })).rejects.toMatchObject({ code: '42703' });
			expect((await sql`select version from utils_workflow.version where id`)[0]!.version).toBe(1);
			expect(
				(await sql`select count(*)::integer as count from information_schema.columns where table_schema='utils_workflow' and table_name='runs' and column_name in ('paused','finished_at','chain_root')`)[
					0
				]!.count,
			).toBe(0);
		} finally {
			await sql`drop table utils_workflow.run_events`;
			await postgres.migrate({ database: sql });
		}
	});
	it('performs no DDL for the current revision while active work holds table and row locks', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'active-migration' });
		const job = (await store.take(host, [identity(Work)]))!;
		const acquired = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
		const holding = sql.begin(async (transaction) => {
			await transaction`select id from utils_workflow.runs where namespace=${namespace} and id=${ref.id} for update`;
			await transaction`select id from utils_workflow.jobs where namespace=${namespace} and id=${job.claim.jobId} for update`;
			acquired.resolve();
			await release.promise;
		});
		await acquired.promise;
		try {
			const migrated = postgres.migrate({ database: sql });
			await Promise.race([
				migrated,
				new Promise<never>((_, reject) =>
					setTimeout(() => reject(new Error('Current migration waited for live relation locks.')), 1000).unref()
				),
			]);
		} finally {
			release.resolve();
			await holding;
		}
		await store.complete(job, success(1), 'permanent');
		expect((await store.get(ref)).state).toBe('completed');
	});
	it('makes new registration wait for migration ownership and validates the resulting revision', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
		const locked = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
		const holding = sql.begin(async (transaction) => {
			await transaction`select pg_advisory_xact_lock(776161003)`;
			locked.resolve();
			await release.promise;
			await transaction`update utils_workflow.version set version=999 where id`;
		});
		await locked.promise;
		let settled = false;
		const registering = store.register('new-host', [], Engine.id, { activations: 1, activities: 1 }, 60_000);
		const observed = registering.then(() => {
			settled = true;
		}, () => {
			settled = true;
		});
		try {
			await new Promise((resolve) => setTimeout(resolve, 75));
			expect(settled).toBe(false);
			release.resolve();
			await holding;
			await expect(registering).rejects.toMatchObject({ code: 'schema_version' });
			await observed;
		} finally {
			release.resolve();
			await holding;
			await sql`update utils_workflow.version set version=10 where id`;
		}
	});
	it('backfills revision nine and charges only committed history changes', async () => {
		await postgres.migrate({ database: sql });
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const ref = await store.jobs(policy).submit(Work, { value: 1 }, { scope: 'ops', key: 'history' });
		const [job] = await sql`select id from utils_workflow.jobs where namespace = ${namespace}`;
		await sql`insert into utils_workflow.instructions (namespace, run, path, fingerprint, type, bytes)
			values (${namespace}, ${ref.id}, 'a', 'one', 'control', 10), (${namespace}, ${ref.id}, 'b', 'two', 'step', 20)`;
		await sql`insert into utils_workflow.events (namespace, run, event, key, value, fingerprint, bytes)
			values (${namespace}, ${ref.id}, 'ready', 'a', '{}', 'event', 5)`;
		await sql`insert into utils_workflow.progress
			(namespace, run, job, effect, generation, sequence, attempt, revision, occurrence, bytes)
			values (${namespace}, ${ref.id}, ${job!.id}, 'read', 1, 1, 1, gen_random_uuid(), '{}', 7)`;
		await sql`alter table utils_workflow.runs drop column history_bytes, drop column instruction_count`;
		await sql`update utils_workflow.version set version=9 where id`;
		await postgres.migrate({ database: sql });
		const totals = async () =>
			(await sql`select history_bytes, instruction_count from utils_workflow.runs
			where namespace = ${namespace} and id = ${ref.id}`)[0];
		expect(await totals()).toEqual({ history_bytes: 42, instruction_count: 2 });
		await expect(sql.begin(async (transaction) => {
			await transaction`delete from utils_workflow.instructions where namespace = ${namespace}`;
			throw new Error('undo');
		})).rejects.toThrow('undo');
		expect(await totals()).toEqual({ history_bytes: 42, instruction_count: 2 });
		await sql`update utils_workflow.progress set bytes = 2 where namespace = ${namespace}`;
		await sql`update utils_workflow.instructions set bytes = 26 where namespace = ${namespace} and path = 'b'`;
		expect(await totals()).toEqual({ history_bytes: 43, instruction_count: 2 });
		await sql`delete from utils_workflow.events where namespace = ${namespace}`;
		await sql`delete from utils_workflow.instructions where namespace = ${namespace} and path = 'a'`;
		expect(await totals()).toEqual({ history_bytes: 28, instruction_count: 1 });
	});
	it('upgrades revision eight with an empty request history', async () => {
		await postgres.migrate({ database: sql });
		await sql`alter table utils_workflow.runs drop column request_hash, drop column request_result`;
		await sql`update utils_workflow.version set version=8 where id`;
		await postgres.migrate({ database: sql });
		expect(await sql`select request_result from utils_workflow.runs where request_hash is not null`).toHaveLength(0);
	});
	it('adds reservations without rewriting existing units on a revision-seven upgrade', async () => {
		await postgres.migrate({ database: sql });
		await sql`update utils_workflow.hosts set draining=true`;
		await sql`drop table utils_workflow.allocations`;
		await sql`alter table utils_workflow.capacity drop column allocation`;
		await sql`insert into utils_workflow.capacity(namespace,owner,dimension,unit) values ('upgrade','compute:node','slot',0)`;
		await sql`update utils_workflow.version set version=7 where id`;
		await postgres.migrate({ database: sql });
		const [unit] = await sql`select allocation from utils_workflow.capacity where namespace='upgrade'`;
		expect(unit!.allocation).toBeNull();
		await using store = postgres.open({ database: sql, namespace: 'upgrade' });
		expect(await store.allocations()).toEqual([]);
	});
	it('keeps queued work through a revision-six upgrade and replaces the drained registration', async (t) => {
		const { store, client, host } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'tenant', key: 'before-upgrade' });
		await store.leave(host);
		await sql`alter table utils_workflow.hosts drop column policy_hashes`;
		await sql`alter table utils_workflow.jobs drop column policyhash`;
		await sql`update utils_workflow.version set version=6 where id`;
		expect(await postgres.planMigrations({ database: sql })).toMatchObject({
			ready: true,
			steps: [{ from: 6, to: 10, action: 'upgrade' }],
		});
		await postgres.migrate({ database: sql });
		const register = (policyHashes: string[]) =>
			store.register(host.id, [identity(Work)], Engine.id, { activations: 1, activities: 1 }, 60_000, { policyHashes });
		const incompatible = await register([]);
		expect(await store.take(incompatible, [identity(Work)])).toBeUndefined();
		const compatible = await register([await fingerprint(policy)]);
		try {
			expect((await store.take(compatible, [identity(Work)]))?.ref.id).toBe(ref.id);
		} finally {
			await store.leave(compatible);
		}
	});
	it('upgrades a drained revision-two schema with legacy unconstrained jobs to the current revision', async () => {
		await sql`update utils_workflow.hosts set draining=true`;
		await sql`alter table utils_workflow.runs drop column location`;
		await sql`alter table utils_workflow.jobs drop column location, drop column affinity`;
		await sql`alter table utils_workflow.hosts drop column compute, drop column affinity`;
		await sql`drop table utils_workflow.compute`;
		await sql`drop table utils_workflow.capacity`;
		await sql`update utils_workflow.version set version=2 where id`;
		expect(await postgres.planMigrations({ database: sql })).toMatchObject({
			status: { target: 10, current: 2, state: 'upgrade' },
			ready: true,
		});
		await postgres.migrate({ database: sql });
		expect(await postgres.migrationStatus({ database: sql })).toMatchObject({ state: 'current', current: 10 });
		const hosts = await sql`select compute,affinity from utils_workflow.hosts`;
		for (const host of hosts) {
			expect(host.compute).toEqual([]);
			expect(host.affinity).toEqual({});
		}
		const jobs = await sql`select location,affinity from utils_workflow.jobs`;
		for (const job of jobs) {
			expect(job.location).toBeNull();
			expect(job.affinity).toBeNull();
		}
	});

	it('upgrades a revision-three schema: escapes an invalid scope, fills job lanes and leaves, and saves tree nodes', async (t) => {
		const { client, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'fair-upgrade' });
		await sql`update utils_workflow.runs set scope='a//b' where namespace=${namespace} and id=${ref.id}`;
		await revisionThree();
		expect(await postgres.planMigrations({ database: sql })).toMatchObject({
			status: { target: 10, current: 3, state: 'upgrade' },
			steps: [{ from: 3, to: 10, action: 'upgrade' }],
		});
		await postgres.migrate({ database: sql });
		expect(await postgres.migrationStatus({ database: sql })).toMatchObject({ state: 'current', current: 10 });
		expect(await sql`select scope,priority from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`)
			.toMatchObject([{ scope: 'a%2F%2Fb', priority: 3 }]);
		expect(
			await sql`select leaf,lane,class,demand,cost,charged,constraints from utils_workflow.jobs where namespace=${namespace} and run=${ref.id}`,
		).toEqual([{
			leaf: 'band:3/a%2F%2Fb',
			lane: `activity:${Work.id}@${Work.version}`,
			class: 'continue',
			demand: { slot: 1 },
			cost: 1,
			charged: null,
			constraints: [],
		}]);
		expect(
			await sql`select path,parent,depth,pass,vtime from utils_workflow.nodes where namespace=${namespace} order by depth`,
		).toEqual([
			{ path: '', parent: null, depth: 0, pass: '0', vtime: '0' },
			{ path: 'band:3', parent: '', depth: 1, pass: '0', vtime: '0' },
			{ path: 'band:3/a%2F%2Fb', parent: 'band:3', depth: 2, pass: '0', vtime: '0' },
			{ path: 'band:3/a%2F%2Fb/.', parent: 'band:3/a%2F%2Fb', depth: 3, pass: '0', vtime: '0' },
		]);
	});
	it('stops the revision-four upgrade on a stored scope with no valid path and changes nothing', async (t) => {
		const { client, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'fair-dots' });
		await sql`update utils_workflow.runs set scope='..' where namespace=${namespace} and id=${ref.id}`;
		await revisionThree();
		await expect(postgres.migrate({ database: sql })).rejects.toMatchObject({ code: 'scope_invalid' });
		expect((await sql`select version from utils_workflow.version where id`)[0]!.version).toBe(3);
		expect(await sql`select scope from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`)
			.toMatchObject([{ scope: '..' }]);
		await sql`update utils_workflow.runs set scope='dots' where namespace=${namespace} and id=${ref.id}`;
		await postgres.migrate({ database: sql });
		expect(await postgres.migrationStatus({ database: sql })).toMatchObject({ state: 'current', current: 10 });
	});
	it('stops the revision-four upgrade when an escaped scope is already the scope of a run with the same key', async (t) => {
		const { client, namespace } = await fixture(t);
		const first = await client.trigger(Work, { value: 1 }, { scope: 'x', key: 'fair-same' });
		const second = await client.trigger(Work, { value: 1 }, { scope: 'y', key: 'fair-same' });
		await sql`update utils_workflow.runs set scope='a//b' where namespace=${namespace} and id=${first.id}`;
		await sql`update utils_workflow.runs set scope='a%2F%2Fb' where namespace=${namespace} and id=${second.id}`;
		await revisionThree();
		await expect(postgres.migrate({ database: sql })).rejects.toMatchObject({ code: 'scope_conflict' });
		expect((await sql`select version from utils_workflow.version where id`)[0]!.version).toBe(3);
		await sql`update utils_workflow.runs set scope='a' where namespace=${namespace} and id=${first.id}`;
		await postgres.migrate({ database: sql });
		expect(await postgres.migrationStatus({ database: sql })).toMatchObject({ state: 'current', current: 10 });
	});
	it('wakes listeners when a job settles and when a host drains', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'fair-notices' });
		const job = (await store.take(host, [identity(Work)]))!;
		const heard: string[] = [];
		const listener = await sql.listen('utils_workflow', (value) => {
			if (value === namespace) heard.push(value);
		});
		try {
			const settled = heard.length;
			await store.complete(job, success(1), 'permanent');
			await waitFor(() => heard.length > settled);
			expect((await store.get(ref)).state).toBe('completed');
			const drained = heard.length;
			await store.leave(host);
			await waitFor(() => heard.length > drained);
		} finally {
			await listener.unlisten();
		}
	});

	it('pauses queued admissions with CAS before idempotence and records attributed control events', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, { scope: 'ops', key: 'pause' });
		expect(await client.pause(ref, control(0))).toEqual({ paused: true, revision: 1 });
		await expect(client.pause(ref, control(0))).rejects.toMatchObject({ code: 'control_conflict' });
		expect(await client.pause(ref, control(1))).toEqual({ paused: true, revision: 1 });
		expect(await store.take(host, [identity(Work)])).toBeUndefined();
		expect(await store.next!()).toBeUndefined();
		expect(await client.resume(ref, control(1))).toEqual({ paused: false, revision: 2 });
		const job = (await store.take(host, [identity(Work)]))!;
		await store.complete(job, success(1), 'permanent');
		await expect(client.pause(ref, control(2))).rejects.toMatchObject({ code: 'control_closed' });
		expect(
			await sql`select action,actor,reason from utils_workflow.run_events where namespace=${namespace} and run=${ref.id} and kind='operator' order by sequence`,
		).toMatchObject([
			{ action: 'pause', actor: 'operations-test', reason: 'Planned maintenance.' },
			{ action: 'resume', actor: 'operations-test', reason: 'Planned maintenance.' },
		]);
	});
	it('allows an already claimed attempt to renew and commit one receipt while paused', async (t) => {
		const { store, client, host, namespace } = await fixture(t);
		const ref = await client.trigger(Work, { value: 7 }, { scope: 'ops', key: 'active-pause' });
		const job = (await store.take(host, [identity(Work)]))!;
		await client.pause(ref, control(0));
		expect((await store.get(ref)).epoch).toBe(job.claim.epoch);
		const before =
			(await sql`select updated_at from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`)[0]!
				.updated_at;
		const events =
			(await sql`select count(*)::integer as count from utils_workflow.run_events where namespace=${namespace} and run=${ref.id}`)[
				0
			]!.count;
		await store.renew(job.claim);
		expect(
			(await sql`select updated_at from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`)[0]!
				.updated_at,
		).toEqual(before);
		expect(
			(await sql`select count(*)::integer as count from utils_workflow.run_events where namespace=${namespace} and run=${ref.id}`)[
				0
			]!.count,
		).toBe(events);
		await sql`create table if not exists operations_business(namespace text primary key, value integer not null)`;
		const result = await store.transaction(
			job.claim,
			{ key: 'commit', input: 7, result: Work.result },
			async (transaction, receipt) => {
				await transaction`insert into operations_business values(${namespace},7)`;
				return await receipt.save(7);
			},
		);
		expect(result.value).toBe(7);
		await store.complete(job, success(7), 'permanent');
		expect((await store.get(ref)).state).toBe('completed');
		expect(
			(await sql`select count(*)::integer as count from utils_workflow.receipts where namespace=${namespace}`)[0]!
				.count,
		).toBe(1);
	});
}
