/**
 * Bounds of the fair claim under pressure: band 5 still gets its weight share while band 1 is saturated, the age sweep
 * reaches a job that weights would hold back, and a host lost in the middle of a batch returns every job and charges
 * each node once.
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
if (!url) throw new Error('Starvation checks require an explicit disposable PostgreSQL database.');
const sql = postgresjs(url, { max: 8, onnotice() {} });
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

async function admit(store: postgres.Store, scope: string, count: number, priority?: 1 | 2 | 3 | 4 | 5) {
	for (let index = 0; index < count; index++) {
		await store.accept({
			definition: identity(Work),
			input: encode({ value: index }, 1024),
			policy,
			scope,
			key: `${scope}#${index}`,
			...(priority === undefined ? {} : { priority }),
		});
	}
}

async function register(store: postgres.Store) {
	return await store.register('h', [identity(Work)], Engine.id, { activations: 1, activities: 256 }, 60_000);
}

/** Every node's pass in one namespace, by path. */
async function passes(namespace: string): Promise<Record<string, number>> {
	const found = await sql<{ path: string; pass: number }[]>`
		select path, pass::float8 as pass from utils_workflow.nodes where namespace = ${namespace}`;
	return Object.fromEntries(found.map((row) => [row.path, row.pass]));
}

describe('starvation bounds', () => {
	it('gives band 5 its weight share while band 1 is saturated', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false, fairness: { every: 0 } });
		await store.configureScope('urgent', { topBand: 1 });
		await admit(store, 'urgent', 200, 1);
		await admit(store, 'later', 10, 5);
		const host = await register(store);
		const scopes: string[] = [];
		for (let index = 0; index < 130; index++) {
			const [job] = await store.takeBatch(host, [identity(Work)], { limit: 1 });
			scopes.push(job!.ref.scope);
		}
		// Band weights 64 against 1: about 1 claim in 63 to 65 goes to band 5.
		const later = scopes.filter((scope) => scope === 'later').length;
		expect(later).toBeGreaterThanOrEqual(1);
		expect(later).toBeLessThanOrEqual(3);
	});

	it('reaches a job that weights hold back within one sweep period', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({
			database: sql,
			namespace,
			notifications: false,
			fairness: { every: 8, ageLimitMs: 100 },
		});
		await store.configureScope('fast', { weight: 1_000_000 });
		await store.configureScope('slow', { weight: 1 });
		await admit(store, 'slow', 2);
		await admit(store, 'fast', 40);
		await new Promise((resolve) => setTimeout(resolve, 150));
		const host = await register(store);
		const scopes: string[] = [];
		for (let index = 0; index < 16; index++) {
			const [job] = await store.takeBatch(host, [identity(Work)], { limit: 1 });
			scopes.push(job!.ref.scope);
		}
		// The first claim takes slow by age order at equal passes; then only the sweep (every 8th pick) reaches it.
		expect(scopes.filter((scope) => scope === 'slow').length).toBe(2);
		expect(scopes.indexOf('slow', 1)).toBeLessThanOrEqual(7);
	});
});

describe('recovery', () => {
	it('returns every job of a host lost mid-batch and charges each node once', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false, fairness: { every: 0 } });
		await admit(store, 'a', 8);
		await admit(store, 'b', 8);
		const host = await register(store);
		const before = await passes(namespace);
		const batch = await store.takeBatch(host, [identity(Work)], { limit: 8 });
		expect(batch.length).toBe(8);
		// The host is gone: every claim expires, and recovery makes each job ready again with a retry.
		await sql`update utils_workflow.jobs set expires = now() - interval '1 second', budget = 5,
			rules = rules || '{"recovery":"retry","retry":"transient"}'::jsonb
			where namespace = ${namespace} and state = 'claimed'`;
		await store.recover(100);
		const [row] = await sql<{ ready: number }[]>`
			select count(*)::int as ready from utils_workflow.jobs where namespace = ${namespace} and state = 'ready'`;
		expect(row!.ready).toBe(16);
		// Leaf passes are back where they were; only parent vtimes moved.
		const after = await passes(namespace);
		for (const path of ['band:3/a/.', 'band:3/b/.', 'band:3/a', 'band:3/b', 'band:3']) {
			expect(after[path]).toBe(before[path]);
		}
	});
});
