/**
 * The fairness views of the inspector: scope and key policies with live counts, capacity units, per-minute claim
 * aggregates and `explain`, which reports each claim test for one job. Each view must agree with what a claim does.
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
if (!url) throw new Error('Inspection checks require an explicit disposable PostgreSQL database.');
const sql = postgresjs(url, { max: 10, onnotice() {} });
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

function open(namespace: string) {
	return postgres.open({ database: sql, namespace, notifications: false, fairness: { every: 0 } });
}

async function admit(store: postgres.Store, scope: string, count: number, constraints?: readonly string[]) {
	const refs = [];
	for (let index = 0; index < count; index++) {
		refs.push(
			await store.accept({
				definition: identity(Work),
				input: encode({ value: index }, 1024),
				policy,
				scope,
				key: `${scope}#${index}`,
				...(constraints === undefined ? {} : { constraints }),
			}),
		);
	}
	return refs;
}

function register(store: postgres.Store, id: string, node?: { id: string; capacity: number }) {
	return store.register(
		id,
		[identity(Work)],
		Engine.id,
		{ activations: 1, activities: 16 },
		60_000,
		node === undefined ? undefined : {
			compute: {
				id,
				generation: 1,
				parent: node.id,
				ancestors: [{ id: node.id, generation: 1, capacity: node.capacity }],
			},
		},
	);
}

/** The first job of a run, as the inspector lists it. */
async function first(inspector: postgres.Inspector, ref: workflow.ReferenceType): Promise<string> {
	return (await inspector.inspect(ref)).jobs[0]!.id;
}

describe('fairness inspection', () => {
	it('lists scope policies with live ready and claimed counts', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const inspector = postgres.inspector({ database: sql, namespace });
		await store.configureScope('acme', { weight: 3000, maxActive: 2 });
		await store.configureScope('acme/sales', { rate: { perSecond: 5, burst: 2 } });
		await store.configureScope('zed', { paused: true });
		await admit(store, 'acme/sales', 4);
		const host = await register(store, 'h');
		expect((await store.takeBatch(host, [identity(Work)], { limit: 8 })).length).toBe(2);

		const all = await inspector.scopes();
		expect(all.items.map((row) => row.path)).toEqual(['acme', 'acme/sales', 'zed']);
		expect(all.items[0]).toMatchObject({ weight: 3000, maxActive: 2, ready: 2, claimed: 2, paused: false });
		expect(all.items[1]!.rate).toEqual({ perSecond: 5, burst: 2 });
		expect(all.items[2]!.paused).toBe(true);

		const page = await inspector.scopes({ prefix: 'acme', limit: 1 });
		expect(page.items.map((row) => row.path)).toEqual(['acme']);
		const rest = await inspector.scopes({ prefix: 'acme', after: page.next! });
		expect(rest.items.map((row) => row.path)).toEqual(['acme/sales']);
		expect(rest.next).toBeNull();
		await expect(inspector.scopes({ prefix: 'zed', after: page.next! })).rejects.toThrow();
	});

	it('lists constraint keys and capacity units with their live use', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const inspector = postgres.inspector({ database: sql, namespace });
		await store.configureConstraint('host:example.com', { maxActive: 5 });
		await admit(store, 'acme', 3, ['host:example.com']);
		const host = await register(store, 'h', { id: 'rack', capacity: 2 });
		expect((await store.takeBatch(host, [identity(Work)], { limit: 8 })).length).toBe(2);

		const keys = await inspector.constraints();
		expect(keys.items).toEqual([
			{ key: 'host:example.com', maxActive: 5, rate: null, paused: false, revision: 0, nextStartAt: null, claimed: 2 },
		]);
		const units = await inspector.capacity();
		expect(units.items).toEqual([{ owner: 'compute:rack', dimension: 'slot', units: 2, held: 2, free: 0 }]);
	});

	it('adds each claim batch to the per-minute aggregates of its scope prefixes', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const inspector = postgres.inspector({ database: sql, namespace });
		await admit(store, 'acme/sales/emea/west', 3);
		await admit(store, 'zed', 1);
		const host = await register(store, 'h');
		expect((await store.takeBatch(host, [identity(Work)], { limit: 2 })).length).toBe(2);
		// Keep the batches in separate buckets without waiting for a wall-clock minute to end.
		await sql`
			update utils_workflow.dispatches
			set minute = minute - interval '1 minute'
			where namespace = ${namespace}
		`;
		expect((await store.takeBatch(host, [identity(Work)], { limit: 8 })).length).toBe(2);
		const now = Date.now();
		const range = {
			from: new Date(now - 3_600_000).toISOString(),
			to: new Date(now + 3_600_000).toISOString(),
		};
		const total = (scope: string) =>
			inspector.dispatches({ scope, ...range }).then((page) =>
				page.items.reduce((sum, row) => sum + row.dispatched, 0)
			);
		expect(await total('')).toBe(4);
		expect(await total('acme')).toBe(3);
		expect(await total('acme/sales/emea')).toBe(3);
		// Only 3 levels are kept.
		expect(await total('acme/sales/emea/west')).toBe(0);
		expect(await total('zed')).toBe(1);
		const dispatches = await inspector.dispatches({ scope: '', ...range });
		expect(dispatches.next).toBeNull();
		expect(dispatches.items.map((minute) => minute.cost)).toEqual([2, 2]);
		for (const minute of dispatches.items) expect(minute.waitMs.max).toBeGreaterThanOrEqual(0);
	});

	it('explains each claim test of one job, in claim order', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const inspector = postgres.inspector({ database: sql, namespace });
		const [held, waiting] = await admit(store, 'acme', 2, ['host:example.com']);
		const job = await first(inspector, waiting!);

		let report = await inspector.explain(waiting!, job);
		expect(report.checks.map((check) => check.check)).toEqual([
			'available',
			'paused',
			'lane',
			'scope',
			'constraint',
			'capacity',
			'band',
			'turn',
		]);
		const failed = () => report.checks.filter((check) => !check.passed).map((check) => check.check);
		// No host yet, and an older job of the same leaf comes first.
		expect(failed()).toEqual(['lane', 'capacity', 'turn']);
		expect(report.checks.find((check) => check.check === 'band')!.detail).toBe('band 3');

		const host = await register(store, 'h');
		await store.configureScope('acme', { rate: { perSecond: 0.5, burst: 1 } });
		await store.configureConstraint('host:example.com', { maxActive: 1 });
		const [taken] = await store.takeBatch(host, [identity(Work)], { limit: 8 });
		expect(taken!.ref.id).toBe(held!.id);
		report = await inspector.explain(waiting!, job);
		expect(failed()).toEqual(['scope', 'constraint']);
		const scope = report.checks.find((check) => check.check === 'scope')!;
		expect(scope.detail).toBe('scope acme has no rate start free');
		expect(scope.nextAt).not.toBeNull();
		expect(report.checks.find((check) => check.check === 'constraint')!.detail).toBe(
			'key host:example.com is at maxActive 1',
		);

		await store.configureScope('acme', { paused: true });
		report = await inspector.explain(waiting!, job);
		expect(report.checks.find((check) => check.check === 'scope')!.detail).toBe('scope acme is paused');
		await expect(inspector.explain(held!, job)).rejects.toThrow();
	});
});
