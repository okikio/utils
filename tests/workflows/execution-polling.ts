import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { identity } from '@okikio/workflow/execution';
import { Engine } from './scenarios/events.ts';
import { Policy, Program, Work } from './scenarios/execution.ts';
import { databaseUrl, kill, queries, sql, start, until } from './execution-fixture.ts';

/** Register the execution polling cases in the parent suite. */
export function registerCases() {
	it('checks the host even on an empty lane and sees work committed after the scan', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const definitions = [identity(Work)];
		const slots = { activations: 1, activities: 2 };
		const old = await store.register('poll', definitions, Engine.id, slots, 60_000);
		expect(await store.takeBatch(old, definitions, { limit: 2 })).toEqual([]);
		const host = await store.register('poll', definitions, Engine.id, slots, 60_000);
		await expect(store.take(old, definitions)).rejects.toMatchObject({ code: 'stale_claim' });

		await store.jobs(Policy).submit(Work, { value: 1 }, { scope: 'poll', key: 'first' });
		expect(await store.take(host, definitions, true)).toBeUndefined();
		// The same host can change definitions without changing the finalizer flag.
		expect(await store.take(host, [identity(Program)], false)).toBeUndefined();
		const jobs = await store.takeBatch(host, definitions, { limit: 2, finalizer: false });
		expect(jobs).toHaveLength(1);
		expect(await store.take(host, definitions)).toBeUndefined();
	});

	it('reads fresh deadlines for repeated filters and follows changes in eligible activities', async () => {
		await using store = postgres.open({ database: sql, namespace: crypto.randomUUID(), notifications: false });
		const activities = [identity(Work)];
		const filter = { activities, finalizers: [] };
		expect(await store.next!(filter)).toBeUndefined();
		await store.jobs(Policy).submit(Work, { value: 1 }, { scope: 'schedule', key: 'ready' });
		expect(await store.next!(filter)).toBe(0);
		activities.pop();
		expect(await store.next!(filter)).toBeUndefined();
		activities.push(identity(Work));
		expect(await store.next!(filter)).toBe(0);
	});

	it('keeps idle queue scans asleep and wakes them when new work commits', async () => {
		const namespace = crypto.randomUUID();
		const child = await start(namespace, { trace: true });
		const statements = queries.get(child)!;
		await until(async () => statements.some((query) => query.includes('deadlines')));
		const before = statements.filter((query) => query.includes('skip locked')).length;
		await new Promise((resolve) => setTimeout(resolve, 250));
		expect(statements.filter((query) => query.includes('skip locked')).length).toBe(before);
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const ref = await client.submit(Program, { mode: 'parallel' }, { scope: 'imports', key: 'wake' });
		expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(10_000) })).toEqual([1, 2]);
		await kill(child);
	});
	it('checks the saved result after a false notice and wakes on a committed block before polling', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		const client = workflow.client({ store, policy: Policy });
		const ref = await client.submit(Program, { mode: 'parallel' }, { scope: 'imports', key: 'result' });
		const host = await store.register(
			'result',
			[identity(Program)],
			Engine.id,
			{ activations: 1, activities: 1 },
			15_000,
		);
		const activation = (await store.activate(host, [identity(Program)]))!;
		const read = store.get;
		let reads = 0;
		store.get = async (reference, options) => {
			const state = await read.call(store, reference, options);
			reads++;
			return state;
		};
		const waiting = client.wait(Program, ref, { intervalMs: 60_000, signal: AbortSignal.timeout(5000) });
		const blocked = expect(waiting).rejects.toMatchObject({ code: 'blocked', snapshot: { ref } });
		// The second read covers the gap while LISTEN connects. A forged payload cannot settle the wait.
		await until(async () => reads >= 2);
		await sql`select pg_notify(${'utils_result_' + ref.id}, 'completed')`;
		await until(async () => reads >= 3);
		await store.block(activation, 'test');
		await blocked;
		await store.leave(host);
	});

	it('shares one result connection and rechecks only attached waiters after reconnect', async () => {
		const namespace = crypto.randomUUID();
		const database = postgresjs(databaseUrl, { max: 1, connection: { application_name: namespace }, onnotice() {} });
		try {
			await using store = postgres.open({ database, namespace });
			const client = workflow.client({ store, policy: Policy });
			const ref = await client.submit(Program, { mode: 'parallel' }, { scope: 'imports', key: 'shared' });
			let first = 0;
			let second = 0;
			const detach = store.onResult!(ref, () => first++);
			const release = store.onResult!(ref, () => second++);
			await until(async () => first === 1 && second === 1);
			const listeners = await sql`select pid from pg_stat_activity
				where application_name=${namespace} and lower(query) like 'listen %'`;
			expect(listeners).toHaveLength(1);
			detach();
			await sql`select pg_terminate_backend(${listeners[0]!.pid})`;
			await until(async () => second >= 2);
			expect(first).toBe(1);
			release();
			await until(async () =>
				(await sql`select pid from pg_stat_activity
					where application_name=${namespace} and lower(query) like 'unlisten %'`).length === 1
			);
		} finally {
			await database.end({ timeout: 1 });
		}
	});

	it('closes its notification session after reconnecting and leaves the application pool usable', async () => {
		const name = crypto.randomUUID();
		const database = postgresjs(databaseUrl, {
			max: 1,
			connection: { application_name: name },
			onnotice() {},
		});
		try {
			await using store = postgres.open({ database, namespace: name });
			let connections = 0;
			const close = await store.subscribe!(() => {
				connections++;
			});
			const first = await until(async () =>
				(await sql`select pid from pg_stat_activity where application_name=${name} and lower(query) like 'listen %'`)[0]
			);
			await sql`select pg_terminate_backend(${first.pid})`;
			await until(async () => connections >= 2);
			await close();
			expect(
				await sql`select pid from pg_stat_activity where application_name=${name} and lower(query) like 'listen %'`,
			).toHaveLength(0);
			expect((await database`select 1 as value`)[0]!.value).toBe(1);
		} finally {
			await database.end({ timeout: 1 });
		}
	});

	it('finds a queued retry that became due after dispatch checked, without polling full or unrelated workers', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const client = workflow.client({ store, policy: Policy });
		await client.submit(Work, { value: 1 }, { scope: 'imports', key: 'retry-boundary' });
		await sql`update utils_workflow.jobs set available=clock_timestamp()+interval '1 hour' where namespace=${namespace}`;
		const host = await store.register('retry', [identity(Work)], Engine.id, { activations: 1, activities: 1 }, 15_000);
		expect(await store.take(host, [identity(Work)])).toBeUndefined();
		// Move the saved deadline across the dispatch/next-deadline boundary without relying on wall-clock sleeps.
		await sql`update utils_workflow.jobs set available=clock_timestamp()-interval '1 millisecond' where namespace=${namespace}`;
		expect(await store.next!({ activities: [identity(Work)], finalizers: [] })).toBe(0);
		expect(await store.next!({ activities: [], finalizers: [] })).toBeUndefined();
		expect(await store.next!({ activities: [identity(Program)], finalizers: [] })).toBeUndefined();
		await store.leave(host);
	});

	it('retries a ready workflow skipped while its row is locked, without waking a full worker', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const client = workflow.client({ store, policy: Policy });
		const ref = await client.submit(Program, { mode: 'parallel' }, { scope: 'imports', key: 'locked' });
		const host = await store.register(
			'locked',
			[identity(Program)],
			Engine.id,
			{ activations: 1, activities: 1 },
			15_000,
		);
		await sql.begin(async (transaction) => {
			await transaction`select id from utils_workflow.runs where namespace=${namespace} and id=${ref.id} for update`;
			expect(await store.activate(host, [identity(Program)])).toBeUndefined();
			expect(await store.next!({ workflows: [identity(Program)], activities: [], finalizers: [] })).toBe(0);
			expect(await store.next!({ workflows: [], activities: [], finalizers: [] })).toBeUndefined();
		});
		expect(await store.activate(host, [identity(Program)])).toBeDefined();
		await store.leave(host);
	});

	it('keeps the first attempt expiry within its deadline even when the lease is longer', async () => {
		const namespace = crypto.randomUUID();
		const policy = workflow.PolicySchema.parse({
			...Policy,
			activities: Policy.activities.map((entry) => ({ ...entry, deadlineMs: 100 })),
		});
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const client = workflow.client({ store, policy });
		await client.submit(Work, { value: 1 }, { scope: 'imports', key: 'deadline' });
		const host = await store.register(
			'deadline',
			[identity(Work)],
			Engine.id,
			{ activations: 1, activities: 1 },
			15_000,
		);
		expect(await store.take(host, [identity(Work)])).toBeDefined();
		const rows = await sql`select expires<=deadline as bounded from utils_workflow.jobs where namespace=${namespace}`;
		expect(rows[0]!.bounded).toBe(true);
		await store.leave(host);
	});

	it('does not publish a transaction that rolls back and does not wake a different namespace', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace });
		let calls = 0;
		const close = await store.subscribe!(() => {
			calls++;
		});
		try {
			const initial = calls;
			await expect(sql.begin(async (transaction) => {
				await transaction`select pg_notify('utils_workflow',${namespace})`;
				throw new Error('rollback');
			})).rejects.toThrow('rollback');
			await sql`select pg_notify('utils_workflow',${crypto.randomUUID()})`;
			await new Promise((resolve) => setTimeout(resolve, 100));
			expect(calls).toBe(initial);
			await sql`select pg_notify('utils_workflow',${namespace})`;
			await until(async () => calls > initial);
		} finally {
			await close();
		}
	});
}
