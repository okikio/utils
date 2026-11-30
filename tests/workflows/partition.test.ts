/**
 * Scope paths, priority bands, demand and shared limit keys of submitted work, saved by the PostgreSQL store. Each new
 * job gets a leaf in the fairness tree, and the store saves every tree node from the root to that leaf.
 */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { after, before, describe, it } from 'node:test';
import type { TestContext } from 'node:test';
import { expect } from '@std/expect';
import postgres from 'postgres';
import * as storage from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { Policy, Work } from './scenarios/execution.ts';

const url = process.env.UTILS_WORKFLOW_TEST_DATABASE_URL;
if (!url) throw new Error('Partition checks require a disposable PostgreSQL database.');
const sql = postgres(url, { max: 4, onnotice() {} });
const policy = workflow.PolicySchema.parse({
	...Policy,
	limits: { ...Policy.limits, pendingRoots: 100 },
	claims: { ...Policy.claims, leaseMs: 60_000 },
});

before(async () => {
	await storage.migrate({ database: sql });
});
after(async () => {
	await sql.end({ timeout: 2 });
});

/** A store and client in a fresh namespace. */
function fixture(test: TestContext) {
	const namespace = crypto.randomUUID();
	const store = storage.open({ database: sql, namespace, notifications: false });
	test.after(async () => {
		await store[Symbol.asyncDispose]();
	});
	return { namespace, store, client: workflow.client({ store, policy }) };
}

/** The fairness columns of the jobs of one run. */
async function jobsOf(namespace: string, run: string) {
	return await sql`select leaf,lane,class,demand,cost,constraints from utils_workflow.jobs
 where namespace=${namespace} and run=${run}`;
}

/** The tree node paths of one namespace, root first. */
async function nodesOf(namespace: string) {
	return (await sql`select path from utils_workflow.nodes where namespace=${namespace} order by depth, path`).map((
		row,
	) => row.path);
}

describe('fair-scheduling options on submit', { concurrency: false, timeout: 30_000 }, () => {
	it('places a submitted activity under band 3 of its scope and saves each tree node', async (t) => {
		const { namespace, client } = fixture(t);
		const ref = await client.trigger(Work, { value: 1 }, {
			scope: 'acme/sales',
			key: 'placed',
			demand: { slot: 1, tab: 1 },
			constraints: ['host:example.com'],
		});
		expect(await jobsOf(namespace, ref.id)).toEqual([{
			leaf: 'band:3/acme/sales',
			lane: `activity:${Work.id}@${Work.version}`,
			class: 'start',
			demand: { slot: 1, tab: 1 },
			cost: 1,
			constraints: ['host:example.com'],
		}]);
		expect(await nodesOf(namespace)).toEqual(['', 'band:3', 'band:3/acme', 'band:3/acme/sales', 'band:3/acme/sales/.']);
		expect(await sql`select priority from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`)
			.toEqual([{ priority: 3 }]);
	});

	it('lowers a requested band to the top band of the scope and keeps the request on the run', async (t) => {
		const { namespace, client } = fixture(t);
		const plain = await client.trigger(Work, { value: 1 }, { scope: 'acme/sales', key: 'plain', priority: 1 });
		expect((await jobsOf(namespace, plain.id))[0]!.leaf).toBe('band:3/acme/sales');
		expect(await sql`select priority from utils_workflow.runs where namespace=${namespace} and id=${plain.id}`)
			.toEqual([{ priority: 1 }]);
		// A grant on the tenant opens band 1; a stricter grant below it wins for that subtree.
		await sql`insert into utils_workflow.scopes(namespace,path,top_band) values (${namespace},'acme',1)`;
		const granted = await client.trigger(Work, { value: 1 }, { scope: 'acme/eng', key: 'granted', priority: 1 });
		expect((await jobsOf(namespace, granted.id))[0]!.leaf).toBe('band:1/acme/eng');
		await sql`insert into utils_workflow.scopes(namespace,path,top_band) values (${namespace},'acme/sales',2)`;
		const limited = await client.trigger(Work, { value: 1 }, { scope: 'acme/sales', key: 'limited', priority: 1 });
		expect((await jobsOf(namespace, limited.id))[0]!.leaf).toBe('band:2/acme/sales');
		// A lower priority than the top band is kept.
		const low = await client.trigger(Work, { value: 1 }, { scope: 'acme/eng', key: 'low', priority: 5 });
		expect((await jobsOf(namespace, low.id))[0]!.leaf).toBe('band:5/acme/eng');
	});

	it('returns the saved run for a resubmission with other scheduling options and changes nothing', async (t) => {
		const { namespace, client } = fixture(t);
		const first = await client.trigger(Work, { value: 1 }, { scope: 'acme', key: 'same', priority: 4 });
		const again = await client.trigger(Work, { value: 1 }, {
			scope: 'acme',
			key: 'same',
			priority: 1,
			demand: { slot: 3 },
			constraints: ['host:a'],
		});
		expect(again.id).toBe(first.id);
		expect(await sql`select priority from utils_workflow.runs where namespace=${namespace} and id=${first.id}`)
			.toEqual([{ priority: 4 }]);
		expect(await jobsOf(namespace, first.id)).toMatchObject([{ leaf: 'band:4/acme', demand: { slot: 1 } }]);
		// The scope stays part of the dedupe key: the same key under another scope is another run.
		const other = await client.trigger(Work, { value: 1 }, { scope: 'acme/sales', key: 'same' });
		expect(other.id).not.toBe(first.id);
	});

	it('rejects a scope that breaks the path rules in the store too', async (t) => {
		const { store } = fixture(t);
		await expect(store.accept({
			definition: identity(Work),
			input: encode({ value: 1 }, policy.limits.inputBytes),
			policy,
			scope: 'acme//sales',
			key: 'direct',
		})).rejects.toThrow(workflow.partition.ScopeError);
	});
});
