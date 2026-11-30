/**
 * Shared compute capacity is kept as unit rows. These checks prove that a held unit is freed by the job's own state,
 * with no release step; that a replaced or resized node gets the right units; and that many hosts racing claim
 * batches under two shared nodes never go above a node's capacity and never deadlock. @module
 */
import { after, before, describe, it } from 'node:test';
import { expect } from '@std/expect';
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { Policy, Work } from './scenarios/execution.ts';
import { Engine } from './scenarios/events.ts';

const url = process.env.UTILS_WORKFLOW_TEST_DATABASE_URL;
if (!url) throw new Error('Capacity checks require an explicit disposable PostgreSQL database.');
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

async function admit(store: postgres.Store, count: number): Promise<void> {
	for (let index = 0; index < count; index++) {
		await store.accept({
			definition: identity(Work),
			input: encode({ value: index }, 1024),
			policy,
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
	const location = workflow.placement.session({ id: 's1', owner: { id: 'owner', generation: 1 }, borrows });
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
