/**
 * Claim and admission locks are narrow. A claim locks free capacity units of its compute ancestors, so hosts under
 * one node take different units, and a submission waits only for the same idempotency key or the same policy's root
 * limits. These checks prove the
 * guarantees the old namespace-wide locks gave still hold: no two hosts admit against one free unit, and duplicate
 * submissions resolve to one run. @module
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
if (!url) throw new Error('Lock checks require an explicit disposable PostgreSQL database.');
const sql = postgresjs(url, { max: 40, onnotice() {} });
before(async () => {
	await postgres.migrate({ database: sql });
});
after(async () => {
	await sql.end({ timeout: 2 });
});

/** Advisory key of the retired namespace-wide claim lock; matches `shared.keys.placement`. */
const PlacementKey = 776161009n;

/** A host process under one compute node that may declare a capacity. */
function compute(host: string, node: string, capacity?: number): workflow.ComputeType {
	return {
		id: host,
		generation: 1,
		parent: node,
		ancestors: [{ id: node, generation: 1, ...(capacity === undefined ? {} : { capacity }) }],
	};
}

/**
 * The shared scenario policy leases a claim for 600 ms. Racing rounds can take longer than that, and an expired claim
 * frees its node capacity by design. A long lease keeps every claim in these checks live until the count is read.
 */
const policy = workflow.PolicySchema.parse({
	...Policy,
	limits: { ...Policy.limits, pendingRoots: 1000 },
	claims: { ...Policy.claims, leaseMs: 60_000 },
});

async function admit(store: postgres.Store, count: number, scope = 'locks'): Promise<void> {
	for (let index = 0; index < count; index++) {
		await store.accept({
			definition: identity(Work),
			input: encode({ value: index }, 1024),
			policy,
			scope,
			key: String(index),
		});
	}
}

describe('narrow claim and admission locks', () => {
	it('skips a locked job before counting the nonblocking batch limit', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 2);
		const host = await store.register('worker', [identity(Work)], Engine.id, { activations: 1, activities: 1 }, 60_000);
		const held = await sql.reserve();
		try {
			await held`begin`;
			const [job] = await held<{ id: string }[]>`select id from utils_workflow.jobs
				where namespace = ${namespace} order by class, available, id limit 1 for update`;
			const batch = await store.takeBatch(host, [identity(Work)], { limit: 1, wait: false });
			expect(batch).toHaveLength(1);
			expect(batch[0]!.claim.jobId).not.toBe(job!.id);
		} finally {
			await held`rollback`;
			held.release();
		}
	});

	it('leaves the next run available while one host waits on its only job', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 2);
		const hosts = await Promise.all(
			['first', 'second'].map((id) =>
				store.register(id, [identity(Work)], Engine.id, { activations: 1, activities: 1 }, 60_000)
			),
		);
		const held = await sql.reserve();
		let first: Promise<workflow.JobType | undefined> | undefined;
		try {
			await held`begin`;
			// Block only the job row. The first host can still reserve the run before waiting on this connection.
			const [job] = await held<{ id: string }[]>`select id from utils_workflow.jobs
				where namespace = ${namespace} order by class, available, id limit 1 for update`;
			first = store.take(hosts[0]!, [identity(Work)]);
			const start = performance.now();
			for (;;) {
				const waiting = await held`select 1 from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid))`;
				if (waiting.length > 0) break;
				if (performance.now() - start > 1000) throw new Error('The first host did not reach the held job.');
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			const second = await store.take(hosts[1]!, [identity(Work)]);
			expect(second).toBeDefined();
			expect(second?.claim.jobId).not.toBe(job!.id);
		} finally {
			await held`rollback`;
			held.release();
			await first;
		}
	});

	it('never admits more claims than a shared node allows, across many racing hosts', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 64);
		const hosts = await Promise.all(
			Array.from(
				{ length: 16 },
				(_, index) =>
					store.register(`h${index}`, [identity(Work)], Engine.id, { activations: 1, activities: 8 }, 60_000, {
						compute: compute(`h${index}`, 'shared', 5),
					}),
			),
		);
		for (let round = 0; round < 4; round++) {
			await Promise.all(hosts.map((host) => store.take(host, [identity(Work)])));
		}
		const [row] = await sql<{ count: number }[]>`
			select count(*)::int as count from utils_workflow.jobs
			where namespace = ${namespace} and state = 'claimed' and expires > clock_timestamp()`;
		expect(row!.count).toBe(5);
	});

	it('never lets claim batches take more than a shared node allows', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 64);
		const hosts = await Promise.all(
			Array.from(
				{ length: 8 },
				(_, index) =>
					store.register(`b${index}`, [identity(Work)], Engine.id, { activations: 1, activities: 16 }, 60_000, {
						compute: compute(`b${index}`, 'shared', 20),
					}),
			),
		);
		const batches = await Promise.all(hosts.map((host) => store.takeBatch(host, [identity(Work)], { limit: 16 })));
		const ids = batches.flat().map((job) => job.claim.jobId);
		expect(ids).toHaveLength(20);
		expect(new Set(ids).size).toBe(20);
		expect(Math.max(...batches.map((batch) => batch.length))).toBeLessThanOrEqual(16);
	});

	it('fills the free slots of a host in one batch and stops at its limit', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 10);
		const host = await store.register('solo', [identity(Work)], Engine.id, { activations: 1, activities: 6 }, 60_000);
		expect(await store.takeBatch(host, [identity(Work)], { limit: 16 })).toHaveLength(6);
		expect(await store.takeBatch(host, [identity(Work)], { limit: 16 })).toHaveLength(0);
		await expect(store.takeBatch(host, [identity(Work)], { limit: 65 })).rejects.toThrow(RangeError);
	});

	it('lets hosts under different nodes claim while another node is busy', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		await admit(store, 2);
		const a = await store.register('a', [identity(Work)], Engine.id, { activations: 1, activities: 1 }, 60_000, {
			compute: compute('a', 'node-a', 1),
		});
		const b = await store.register('b', [identity(Work)], Engine.id, { activations: 1, activities: 1 }, 60_000, {
			compute: compute('b', 'node-b', 1),
		});
		// Hold node A's only unit and the old namespace lock, as a slow claim on node A would.
		const held = await sql.reserve();
		try {
			await held`begin`;
			await held`select unit from utils_workflow.capacity
				where namespace = ${namespace} and owner = 'compute:node-a' for update`;
			await held`select pg_advisory_xact_lock(hashtextextended(${namespace}, ${PlacementKey}))`;
			const started = performance.now();
			expect(await store.take(b, [identity(Work)])).toBeDefined();
			expect(performance.now() - started).toBeLessThan(1500);
			// A worker's batch does not queue: it learns at once that node A's free unit is locked.
			await expect(store.takeBatch(a, [identity(Work)], { limit: 2, wait: false })).rejects.toMatchObject({
				code: 'capacity_busy',
			});
			// Node A's host waits for the held unit and gives up at the store's two-second lock timeout.
			await expect(store.take(a, [identity(Work)])).rejects.toThrow();
		} finally {
			await held`rollback`;
			held.release();
		}
		expect(await store.take(a, [identity(Work)])).toBeDefined();
	});

	it('resolves concurrent duplicate submissions to one run', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		for (let trial = 0; trial < 20; trial++) {
			const request = {
				definition: identity(Work),
				input: encode({ value: trial }, 1024),
				policy,
				scope: 'duplicate',
				key: `k${trial}`,
			};
			const refs = await Promise.all(Array.from({ length: 8 }, () => store.accept(request)));
			expect(new Set(refs.map((ref) => ref.id)).size).toBe(1);
		}
		const [row] = await sql<{ count: number }[]>`
			select count(*)::int as count from utils_workflow.runs where namespace = ${namespace}`;
		expect(row!.count).toBe(20);
	});

	it('keeps pending-root limits exact under concurrent distinct submissions', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const limited = workflow.PolicySchema.parse({ ...Policy, limits: { ...Policy.limits, pendingRoots: 7 } });
		const results = await Promise.allSettled(
			Array.from({ length: 24 }, (_, index) =>
				store.accept({
					definition: identity(Work),
					input: encode({ value: index }, 1024),
					policy: limited,
					scope: 'limit',
					key: String(index),
				})),
		);
		expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(7);
		for (const result of results) {
			if (result.status === 'rejected') expect(result.reason).toMatchObject({ code: 'admission_capacity' });
		}
	});
});
