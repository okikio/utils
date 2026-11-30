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
