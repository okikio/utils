/**
 * Shared compute capacity is kept as unit rows. These checks prove that a held unit is freed by the job's own state,
 * with no release step; that a replaced or resized node gets the right units; and that many hosts racing claim
 * batches under two shared nodes never go above a node's capacity and never deadlock. @module
 */
import { execPath } from 'node:process';
import { databaseUrl } from './fixtures/database.ts';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { after, before, describe, it } from 'node:test';
import { expect } from '@std/expect';
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { placement } from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { Policy, Work } from './scenarios/execution.ts';
import { Engine } from './scenarios/events.ts';

const url = databaseUrl();
const sql = postgresjs(url, { max: 40, onnotice() {} });
before(async () => {
	await postgres.migrate({ database: sql });
});
after(async () => {
	await sql.end({ timeout: 2 });
});

/** Leases outlast a slow, loaded run, so a claim never expires and frees its unit while a check counts it. */
const policy = workflow.PolicySchema.parse({
	...Policy,
	claims: { leaseMs: 60_000, renewEveryMs: 1000, recoverEveryMs: 25 },
	limits: { ...Policy.limits, pendingRoots: 10_000 },
});

/** A host process under one compute node of a given generation and capacity. */
function compute(host: string, node: string, capacity: number, generation = 1): workflow.ComputeType {
	return { id: host, generation: 1, parent: node, ancestors: [{ id: node, generation, capacity }] };
}

async function admit(store: postgres.Store, count: number, contract = policy): Promise<void> {
	for (let index = 0; index < count; index++) {
		await store.accept({
			definition: identity(Work),
			input: encode({ value: index }, 1024),
			policy: contract,
			scope: 'capacity',
			key: String(index),
		});
	}
}

async function register(store: postgres.Store, id: string, node: string, capacity: number, generation = 1) {
	return await store.register(id, [identity(Work)], Engine.id, { activations: 1, activities: 16 }, 60_000, {
		compute: compute(id, node, capacity, generation),
	});
}

/** Rows of one node's units: how many exist and how many name a job that is still claimed. */
async function units(namespace: string, node: string): Promise<{ total: number; held: number }> {
	const [row] = await sql<{ total: number; held: number }[]>`
		select count(*)::int as total,
			count(*) filter (where exists (
				select 1 from utils_workflow.jobs j
				where j.namespace = c.namespace and j.id = c.job and j.generation = c.generation
					and j.state = 'claimed' and j.expires > clock_timestamp()
			))::int as held
		from utils_workflow.capacity c
		where c.namespace = ${namespace} and c.owner = ${`compute:${node}`}`;
	return row!;
}

const done = { type: 'success' as const, value: encode(1, 1024) };

describe('compute capacity units', () => {
	it('frees a unit when its job settles, with no release step', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 4);
		const a = await register(store, 'a', 'shared', 2);
		const b = await register(store, 'b', 'shared', 2);
		const first = await store.take(a, [identity(Work)]);
		expect(await store.take(b, [identity(Work)])).toBeDefined();
		expect(await store.take(b, [identity(Work)])).toBeUndefined();
		expect(await units(namespace, 'shared')).toEqual({ total: 2, held: 2 });
		await store.complete(first!, done, 'permanent');
		expect(await units(namespace, 'shared')).toEqual({ total: 2, held: 1 });
		expect(await store.take(b, [identity(Work)])).toBeDefined();
	});

	it('skips a locked slot and takes the other equally old slot before a newer one', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 2);
		const host = await register(store, 'a', 'shared', 3);
		await sql`update utils_workflow.capacity set since = current_timestamp - interval '1 day'
			where namespace=${namespace} and unit in (1,2)`;
		await sql.begin(async (transaction) => {
			await transaction`select unit from utils_workflow.capacity where namespace=${namespace} and unit=1 for update`;
			const [job] = await store.takeBatch(host, [identity(Work)], { limit: 1, wait: false });
			const [row] = await transaction`select unit from utils_workflow.capacity
				where namespace=${namespace} and job=${job!.claim.jobId}`;
			expect(row!.unit).toBe(2);
		});
		const next = await store.take(host, [identity(Work)]);
		const [row] = await sql`select unit from utils_workflow.capacity
			where namespace=${namespace} and job=${next!.claim.jobId}`;
		expect(row!.unit).toBe(1);
	});

	it('frees a unit when its claim expires', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 2);
		const a = await register(store, 'a', 'shared', 1);
		const b = await register(store, 'b', 'shared', 1);
		const job = await store.take(a, [identity(Work)]);
		expect(await store.take(b, [identity(Work)])).toBeUndefined();
		await sql`update utils_workflow.jobs set expires = clock_timestamp() - interval '1 second'
			where namespace = ${namespace} and id = ${job!.claim.jobId}`;
		expect(await store.take(b, [identity(Work)])).toBeDefined();
	});

	it('resizes units with the node and frees them when a new generation replaces it', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 8);
		const old = await register(store, 'old', 'node', 2);
		expect((await store.takeBatch(old, [identity(Work)], { limit: 4 })).length).toBe(2);
		expect(await units(namespace, 'node')).toEqual({ total: 2, held: 2 });
		const fresh = await register(store, 'fresh', 'node', 3, 2);
		// Claims of the replaced node no longer count, so all three units of the new generation are free.
		expect(await units(namespace, 'node')).toEqual({ total: 3, held: 0 });
		expect((await store.takeBatch(fresh, [identity(Work)], { limit: 8 })).length).toBe(3);
		await register(store, 'small', 'node', 1, 3);
		expect((await units(namespace, 'node')).total).toBe(1);
	});

	it('refuses a compute capacity above 65,536 units', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await expect(register(store, 'big', 'node', 65_537)).rejects.toThrow(RangeError);
	});

	it('keeps every shared node within capacity and never deadlocks under racing batches', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 600);
		const limits = { left: 7, right: 9 };
		const hosts = await Promise.all(
			Array.from(
				{ length: 16 },
				(_, index) => register(store, `h${index}`, index % 2 ? 'right' : 'left', index % 2 ? 9 : 7),
			),
		);
		const running: workflow.JobType[] = [];
		for (let round = 0; round < 40; round++) {
			const results = await Promise.allSettled(
				hosts.map((host, index) =>
					store.takeBatch(host, [identity(Work)], { limit: 1 + ((round + index) % 4), wait: (round + index) % 3 === 0 })
				),
			);
			for (const result of results) {
				if (result.status === 'fulfilled') running.push(...result.value);
				// Only a busy unit may refuse a batch; a deadlock (40P01) or a lock timeout fails the test.
				else expect(result.reason).toMatchObject({ code: 'capacity_busy' });
			}
			for (const node of ['left', 'right'] as const) {
				const counted = await units(namespace, node);
				expect(counted.total).toBe(limits[node]);
				expect(counted.held).toBeLessThanOrEqual(limits[node]);
			}
			const [row] = await sql<{ count: number }[]>`
				select count(*)::int as count from utils_workflow.jobs
				where namespace = ${namespace} and state = 'claimed'`;
			expect(row!.count).toBeLessThanOrEqual(limits.left + limits.right);
			// Settle about half of the running jobs, oldest first.
			const settled = running.splice(0, Math.ceil(running.length / 2));
			await Promise.all(settled.map((job) => store.complete(job, done, 'permanent')));
		}
		await Promise.all(running.splice(0).map((job) => store.complete(job, done, 'permanent')));
		expect(await units(namespace, 'left')).toEqual({ total: 7, held: 0 });
		expect(await units(namespace, 'right')).toEqual({ total: 9, held: 0 });
	});
});

/** A host process on the leaf `owner`, which a session's placement names as its exact executor. */
async function onOwner(store: postgres.Store, id: string) {
	return await store.register(id, [identity(Work)], Engine.id, { activations: 1, activities: 16 }, 60_000, {
		compute: { id: 'owner', generation: 1 },
	});
}

/** Admit `count` root activities that borrow one session with the given limit. */
async function borrowing(store: postgres.Store, count: number, borrows: number, from = 0): Promise<void> {
	const location = placement.session({ id: 's1', owner: { id: 'owner', generation: 1 }, borrows });
	for (let index = from; index < from + count; index++) {
		await store.accept({
			definition: identity(Work),
			input: encode({ value: index }, 1024),
			policy,
			scope: 'capacity',
			key: `s${index}`,
			location,
		});
	}
}

/** How many claimed jobs hold a borrow of session `s1`. */
async function borrowed(namespace: string): Promise<number> {
	const [row] = await sql<{ held: number }[]>`
		select count(*)::int as held from utils_workflow.capacity c
		where c.namespace = ${namespace} and c.owner = 'session:s1' and c.dimension = 'borrow'
			and exists (
				select 1 from utils_workflow.jobs j
				where j.namespace = c.namespace and j.id = c.job and j.generation = c.generation
					and j.state = 'claimed' and j.expires > clock_timestamp()
			)`;
	return row!.held;
}

describe('session borrows', () => {
	it('claims at most maximumBorrows jobs of one session, then frees a borrow on settle', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await borrowing(store, 6, 2);
		const hosts = await Promise.all(['a', 'b', 'c'].map((id) => onOwner(store, id)));
		const claimed = (await Promise.all(hosts.map((host) => store.takeBatch(host, [identity(Work)], { limit: 4 }))))
			.flat();
		expect(claimed.length).toBe(2);
		expect(claimed.every((job) => job.location?.session?.id === 's1')).toBe(true);
		expect(await borrowed(namespace)).toBe(2);
		await store.complete(claimed[0]!, done, 'permanent');
		expect((await store.takeBatch(hosts[0]!, [identity(Work)], { limit: 4 })).length).toBe(1);
		expect(await borrowed(namespace)).toBe(2);
	});

	it('claims other work while every borrow of a session is held', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		// More session jobs than one candidate scan reads, then one job with no session.
		await borrowing(store, 40, 1);
		await admit(store, 1);
		const host = await onOwner(store, 'a');
		// The batch takes one session job, then reads the leaf again and finds the job with no session.
		const taken = await store.takeBatch(host, [identity(Work)], { limit: 4 });
		expect(taken.length).toBe(2);
		expect(taken.filter((job) => job.location?.session === undefined).length).toBe(1);
		expect((await store.takeBatch(host, [identity(Work)], { limit: 4 })).length).toBe(0);
	});

	it('uses a lower limit at once and keeps the higher unit rows idle', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await borrowing(store, 3, 3);
		await borrowing(store, 3, 1, 3);
		const host = await onOwner(store, 'a');
		const claimed = await store.takeBatch(host, [identity(Work)], { limit: 8 });
		// The first three jobs borrow below 3; the last three borrow below 1, which those claims already hold.
		expect(claimed.length).toBe(3);
		expect(await borrowed(namespace)).toBe(3);
	});

	it('never lets racing hosts hold more borrows than the limit', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await borrowing(store, 200, 3);
		const hosts = await Promise.all(Array.from({ length: 12 }, (_, index) => onOwner(store, `h${index}`)));
		const running: workflow.JobType[] = [];
		for (let round = 0; round < 20; round++) {
			const batches = await Promise.all(
				hosts.map((host, index) => store.takeBatch(host, [identity(Work)], { limit: 1 + ((round + index) % 4) })),
			);
			running.push(...batches.flat());
			expect(running.length).toBeLessThanOrEqual(3);
			expect(await borrowed(namespace)).toBe(running.length);
			await Promise.all(
				running.splice(0, Math.ceil(running.length / 2)).map((job) => store.complete(job, done, 'permanent')),
			);
		}
	});
});

describe('external compute reservations', () => {
	it('keeps the only slot while a process survives natural claim expiry and worker replacement', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await using replacement = postgres.open({ database: sql, namespace, notifications: false });
		const inspector = postgres.inspector({ database: sql, namespace });
		await admit(
			store,
			2,
			workflow.PolicySchema.parse({
				...policy,
				claims: { leaseMs: 2000, renewEveryMs: 200, recoverEveryMs: 100 },
			}),
		);
		const first = await register(store, 'original', 'shared', 1);
		const second = await register(replacement, 'other', 'shared', 1);
		const job = (await store.take(first, [identity(Work)]))!;
		const provider = 'node';
		const id = await store.allocate(job.claim, provider);
		const child = spawn(execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
		const closed = once(child, 'close');
		try {
			await once(child, 'spawn');
			expect(await replacement.take(second, [identity(Work)])).toBeUndefined();
			// Let the database lease expire without rewriting the job or killing its process.
			await sql`select pg_sleep(greatest(0, extract(epoch from expires - clock_timestamp())))
				from utils_workflow.jobs where namespace = ${namespace} and id = ${job.claim.jobId}`;
			await expect(store.complete(job, done, 'permanent')).rejects.toMatchObject({ code: 'stale_claim' });
			await expect(store.allocate(job.claim, provider)).rejects.toMatchObject({ code: 'stale_claim' });
			expect(child.exitCode).toBeNull();
			expect(child.signalCode).toBeNull();
			expect(await replacement.take(second, [identity(Work)])).toBeUndefined();
			const next = await register(replacement, 'next', 'shared', 1, 2);
			expect(await replacement.take(next, [identity(Work)])).toBeUndefined();
			expect((await inspector.capacity()).items[0]).toMatchObject({ held: 1, free: 0 });
			expect(await replacement.allocations()).toMatchObject([{
				id,
				provider,
				jobId: job.claim.jobId,
				hostId: 'original',
				owners: [{ id: 'shared', generation: 1, capacity: 1 }],
			}]);
			const stop = { id, provider, evidence: 'child-closed' };
			await expect(replacement.confirmStopped({ ...stop, provider: 'other' })).rejects.toMatchObject({
				code: 'allocation_conflict',
			});
			expect(await replacement.take(next, [identity(Work)])).toBeUndefined();
			child.kill();
			await closed;
			await replacement.confirmStopped(stop);
			const retry = (await replacement.take(next, [identity(Work)]))!;
			const other = await replacement.allocate(retry.claim, provider);
			expect(other).not.toBe(id);
			await replacement.confirmStopped(stop);
			await expect(replacement.confirmStopped({ ...stop, evidence: 'different' })).rejects.toMatchObject({
				code: 'allocation_conflict',
			});
			expect(await replacement.allocations()).toMatchObject([{ id: other }]);
			await replacement.confirmStopped({ ...stop, id: other, evidence: 'never-started' });
		} finally {
			if (child.exitCode === null && child.signalCode === null) child.kill();
			await closed;
		}
	});

	it('reserves every bounded ancestor once and rejects partial locks, copied claims and conflicting retries', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await using unrelated = postgres.open({ database: sql, namespace: crypto.randomUUID(), notifications: false });
		await admit(store, 2);
		const host = await store.register('agent', [identity(Work)], Engine.id, { activations: 1, activities: 2 }, 60_000, {
			compute: { ...compute('agent', 'rack', 1), capacity: 1 },
		});
		const job = (await store.take(host, [identity(Work)]))!;
		const { claim } = job;
		await expect(store.allocate({ ...claim }, 'node')).rejects.toMatchObject({ code: 'claim_binding' });
		await sql.begin(async (transaction) => {
			await transaction`select 1 from utils_workflow.capacity where namespace = ${namespace} and owner = 'compute:rack' for update`;
			await expect(store.allocate(claim, 'node')).rejects.toMatchObject({ code: 'capacity_busy' });
			expect(await store.allocations()).toEqual([]);
		});
		const [id, duplicate] = await Promise.all([store.allocate(claim, 'node'), store.allocate(claim, 'node')]);
		expect(duplicate).toBe(id);
		await expect(store.allocate(claim, 'other')).rejects.toMatchObject({ code: 'allocation_conflict' });
		expect(await store.allocations()).toMatchObject([{
			id,
			owners: [{ id: 'rack', generation: 1, capacity: 1 }, { id: 'agent', parent: 'rack', generation: 1, capacity: 1 }],
		}]);
		expect(await unrelated.allocations()).toEqual([]);
		const stop = { id, provider: 'node', evidence: 'never-started' };
		await expect(unrelated.confirmStopped(stop)).rejects.toMatchObject({ code: 'allocation_conflict' });
		await expect(store.confirmStopped({ ...stop, evidence: ' ' })).rejects.toThrow(RangeError);
		await Promise.all([store.confirmStopped(stop), store.confirmStopped(stop)]);
		await expect(store.allocate(claim, 'node')).rejects.toMatchObject({ code: 'allocation_conflict' });
		expect(await store.take(host, [identity(Work)])).toBeUndefined();
		await store.complete(job, done, 'permanent');
		expect(await store.take(host, [identity(Work)])).toBeDefined();
	});

	it('rejects a resize that would discard a reservation and pages outstanding launches', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 2);
		const host = await register(store, 'worker', 'rack', 2);
		const batch = await store.takeBatch(host, [identity(Work)], { limit: 2 });
		const ids = [];
		for (const job of batch) {
			ids.push(await store.allocate(job.claim, 'node'));
			await store.complete(job, done, 'permanent');
		}
		await expect(register(store, 'other', 'rack', 1, 2)).rejects.toMatchObject({ code: 'allocation_active' });
		const [first] = await store.allocations({ limit: 1 });
		const [last] = await store.allocations({ after: first!.id });
		expect([first!.id, last!.id]).toEqual(ids.sort());
		await expect(store.allocations({ limit: 101 })).rejects.toThrow(RangeError);
		for (const id of ids) await store.confirmStopped({ id, provider: 'node', evidence: 'never-started' });
		expect(await store.allocations()).toEqual([]);
		await register(store, 'other', 'rack', 1, 2);
	});
});
