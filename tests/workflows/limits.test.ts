/**
 * Scope and constraint limits in the fair claim: `maxActive`, a GCRA start rate and `paused`. Limits hold under many
 * racing hosts, a child scope never exceeds its parent, and settled or recovered work frees its place at once,
 * because active counts are read from the jobs table.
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
if (!url) throw new Error('Limit checks require an explicit disposable PostgreSQL database.');
const sql = postgresjs(url, { max: 40, onnotice() {} });
before(async () => {
	await postgres.migrate({ database: sql });
});
after(async () => {
	await sql.end({ timeout: 2 });
});

const policy = workflow.PolicySchema.parse({
	...Policy,
	claims: { leaseMs: 60_000, renewEveryMs: 1000, recoverEveryMs: 25 },
	limits: { ...Policy.limits, pendingRoots: 10_000 },
});
const done = { type: 'success' as const, value: encode(1, 1024) };

function open(namespace: string) {
	return postgres.open({ database: sql, namespace, notifications: false, fairness: { every: 0 } });
}

async function admit(store: postgres.Store, scope: string, count: number, constraints?: readonly string[]) {
	for (let index = 0; index < count; index++) {
		await store.accept({
			definition: identity(Work),
			input: encode({ value: index }, 1024),
			policy,
			scope,
			key: `${scope}#${index}#${constraints?.join(',') ?? ''}`,
			...(constraints === undefined ? {} : { constraints }),
		});
	}
}

async function hosts(store: postgres.Store, count: number) {
	return await Promise.all(
		Array.from(
			{ length: count },
			(_, index) =>
				store.register(`h${index}`, [identity(Work)], Engine.id, { activations: 1, activities: 16 }, 60_000),
		),
	);
}

/** Claimed jobs per run scope, read from the jobs table. */
async function claimed(namespace: string): Promise<Record<string, number>> {
	const found = await sql<{ scope: string; count: number }[]>`
		select r.scope, count(*)::int as count from utils_workflow.jobs j
		join utils_workflow.runs r on r.namespace = j.namespace and r.id = j.run
		where j.namespace = ${namespace} and j.state = 'claimed' group by r.scope`;
	return Object.fromEntries(found.map((row) => [row.scope, row.count]));
}

/** Race every host for `rounds` rounds and settle half of the running jobs after each; `check` runs after each round. */
async function race(
	store: postgres.Store,
	all: readonly workflow.HostType[],
	rounds: number,
	check: (running: readonly workflow.JobType[]) => Promise<void>,
): Promise<number> {
	const running: workflow.JobType[] = [];
	let total = 0;
	for (let round = 0; round < rounds; round++) {
		const batches = await Promise.all(
			all.map((host, index) =>
				store.takeBatch(host, [identity(Work)], { limit: 1 + ((round + index) % 4), wait: false }).catch(() => [])
			),
		);
		running.push(...batches.flat());
		total += batches.flat().length;
		await check(running);
		await Promise.all(
			running.splice(0, Math.ceil(running.length / 2)).map((job) => store.complete(job, done, 'permanent')),
		);
	}
	return total;
}

describe('scope limits', () => {
	it('never runs more than maxActive of a scope across 16 racing hosts', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await store.configureScope('acme', { maxActive: 3 });
		await admit(store, 'acme/sales', 60);
		await admit(store, 'zed', 60);
		const total = await race(store, await hosts(store, 16), 12, async () => {
			expect((await claimed(namespace))['acme/sales'] ?? 0).toBeLessThanOrEqual(3);
		});
		expect(total).toBeGreaterThan(12);
	});

	it('keeps a child under its parent limit', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await store.configureScope('acme', { maxActive: 2 });
		await store.configureScope('acme/sales', { maxActive: 5 });
		await admit(store, 'acme/sales', 10);
		const [host] = await hosts(store, 1);
		expect((await store.takeBatch(host!, [identity(Work)], { limit: 8 })).length).toBe(2);
	});

	it('skips an old job under a paused ancestor on a sweep and takes it after resume', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({
			database: sql,
			namespace,
			notifications: false,
			fairness: { every: 1, ageLimitMs: 0 },
		});
		await store.configureScope('acme', { paused: true });
		await admit(store, 'acme/sales', 1);
		await admit(store, 'zed', 1);
		const [host] = await hosts(store, 1);
		const take = () => store.takeBatch(host!, [identity(Work)], { limit: 2, wait: false });
		expect((await take()).map((job) => job.ref.scope)).toEqual(['zed']);
		await store.configureScope('acme', {});
		expect((await take()).map((job) => job.ref.scope)).toEqual(['acme/sales']);
	});

	it('applies namespace pauses, active limits and start rates across unrelated scopes', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'acme/sales', 2);
		await admit(store, 'zed', 2);
		const [host] = await hosts(store, 1);
		const take = () => store.takeBatch(host!, [identity(Work)], { limit: 4, wait: false });
		await store.configureScope('', { paused: true });
		expect(await take()).toEqual([]);
		await store.configureScope('', { maxActive: 1 });
		const first = await take();
		expect(first.length).toBe(1);
		expect(await take()).toEqual([]);
		await store.complete(first[0]!, done, 'permanent');
		await store.configureScope('', { rate: { perSecond: 1, burst: 1 } });
		expect((await take()).length).toBe(1);
		expect(await take()).toEqual([]);
	});

	it('keeps a sibling available while a parent and its child are paused', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'acme/team', 1);
		await admit(store, 'other', 1);
		await store.configureScope('acme', { paused: true });
		await store.configureScope('acme/team', { paused: true });
		const [host] = await hosts(store, 1);
		const take = () => store.takeBatch(host!, [identity(Work)], { limit: 2 });
		expect((await take()).map((job) => job.ref.scope)).toEqual(['other']);
		await store.configureScope('acme', {});
		expect(await take()).toEqual([]);
		await store.configureScope('acme/team', {});
		expect((await take()).map((job) => job.ref.scope)).toEqual(['acme/team']);
	});

	it('holds a paused scope and runs the others', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await store.configureScope('acme', { paused: true });
		await admit(store, 'acme', 5);
		await admit(store, 'zed', 5);
		const [host] = await hosts(store, 1);
		const batch = await store.takeBatch(host!, [identity(Work)], { limit: 8 });
		expect(batch.map((job) => job.ref.scope)).toEqual(['zed', 'zed', 'zed', 'zed', 'zed']);
		await store.configureScope('acme', {});
		expect((await store.takeBatch(host!, [identity(Work)], { limit: 8 })).length).toBe(5);
	});

	it('starts at most burst jobs at once under a rate, then one per emission', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await store.configureScope('acme', { rate: { perSecond: 4, burst: 2 } });
		await admit(store, 'acme', 10);
		const [host] = await hosts(store, 1);
		expect((await store.takeBatch(host!, [identity(Work)], { limit: 8 })).length).toBe(2);
		expect((await store.takeBatch(host!, [identity(Work)], { limit: 8 })).length).toBe(0);
		await new Promise((resolve) => setTimeout(resolve, 300));
		expect((await store.takeBatch(host!, [identity(Work)], { limit: 8 })).length).toBe(1);
	});

	it('frees a place when a held job settles or its claim is recovered', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await store.configureScope('acme', { maxActive: 1 });
		await admit(store, 'acme', 3);
		const [host] = await hosts(store, 1);
		const [first] = await store.takeBatch(host!, [identity(Work)], { limit: 4 });
		expect(await store.takeBatch(host!, [identity(Work)], { limit: 4 })).toEqual([]);
		await store.complete(first!, done, 'permanent');
		const [second] = await store.takeBatch(host!, [identity(Work)], { limit: 4 });
		expect(second).toBeDefined();
		await sql`update utils_workflow.jobs set expires = now() - interval '1 second'
			where namespace = ${namespace} and id = ${second!.claim.jobId}`;
		expect((await store.takeBatch(host!, [identity(Work)], { limit: 4 })).length).toBe(1);
	});

	it('rejects a policy outside its ranges', async () => {
		await using store = open(crypto.randomUUID());
		await expect(store.configureScope('acme', { weight: 0 })).rejects.toThrow(RangeError);
		await expect(store.configureScope('acme', { rate: { perSecond: 0, burst: 1 } })).rejects.toThrow(RangeError);
		await expect(store.configureScope('a//b', {})).rejects.toThrow();
		await expect(store.configureConstraint('', {})).rejects.toThrow(RangeError);
	});
});

describe('constraint keys', () => {
	it('never runs more than maxActive jobs of one key across scopes and 16 racing hosts', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await store.configureConstraint('host:example.com', { maxActive: 2 });
		await admit(store, 'a', 40, ['host:example.com']);
		await admit(store, 'b', 40, ['host:example.com']);
		await admit(store, 'c', 40);
		const total = await race(store, await hosts(store, 16), 12, async () => {
			const [row] = await sql<{ count: number }[]>`
				select count(*)::int as count from utils_workflow.jobs where namespace = ${namespace}
				and state = 'claimed' and constraints @> '["host:example.com"]'::jsonb`;
			expect(row!.count).toBeLessThanOrEqual(2);
		});
		expect(total).toBeGreaterThan(12);
	});

	it('passes over a job whose key is held and takes the next one in its leaf', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await store.configureConstraint('slow', { paused: true });
		await admit(store, 'a', 2, ['slow']);
		await admit(store, 'a', 2, ['fast']);
		const [host] = await hosts(store, 1);
		const batch = await store.takeBatch(host!, [identity(Work)], { limit: 8 });
		expect(batch.length).toBe(2);
	});

	it('limits starts of a key by its rate', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await store.configureConstraint('api', { rate: { perSecond: 2, burst: 1 } });
		await admit(store, 'a', 5, ['api']);
		const [host] = await hosts(store, 1);
		expect((await store.takeBatch(host!, [identity(Work)], { limit: 8 })).length).toBe(1);
		expect((await store.takeBatch(host!, [identity(Work)], { limit: 8 })).length).toBe(0);
	});
});
