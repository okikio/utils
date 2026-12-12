/**
 * Operator controls: each writes its audit row in the same transaction as the change, and fails without a change when
 * the revision the operator read is out of date.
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
if (!url) throw new Error('Control checks require an explicit disposable PostgreSQL database.');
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
const done = { type: 'success' as const, value: encode(1, 1024) };
const who = { actor: 'ops@example.com', reason: 'Incident 42' };

function open(namespace: string) {
	return postgres.open({ database: sql, namespace, notifications: false, fairness: { every: 0 } });
}

async function admit(store: postgres.Store, scope: string, count: number) {
	const refs = [];
	for (let index = 0; index < count; index++) {
		refs.push(
			await store.accept({
				definition: identity(Work),
				input: encode({ value: index }, 1024),
				policy,
				scope,
				key: `${scope}#${index}`,
			}),
		);
	}
	return refs;
}

/** The audit rows of operator controls that are not tied to one run. */
async function changes(namespace: string) {
	return await sql<{ kind: string; target: string; action: string; actor: string; detail: Record<string, unknown> }[]>`
		select kind, target, action, actor, detail from utils_workflow.changes where namespace = ${namespace}
		order by created`;
}

/** The audit rows of one run. */
async function audit(namespace: string, run: string) {
	return await sql<{ action: string; reason: string }[]>`
		select action, reason from utils_workflow.audit where namespace = ${namespace} and run = ${run} order by created`;
}

describe('operator controls', () => {
	it('configures a scope and a key with a revision check and an audit row', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		expect(await store.configureScope('acme', { maxActive: 2 }, { ...who, revision: 0 })).toEqual({ revision: 0 });
		expect(await store.configureScope('acme', { maxActive: 3 }, { ...who, revision: 0 })).toEqual({ revision: 1 });
		await expect(store.configureScope('acme', { maxActive: 4 }, { ...who, revision: 0 })).rejects.toMatchObject({
			code: 'control_conflict',
		});
		const [scope] = (await postgres.inspector({ database: sql, namespace }).scopes()).items;
		expect(scope).toMatchObject({ path: 'acme', maxActive: 3, revision: 1 });
		expect(await store.configureConstraint('host:a', { paused: true }, who)).toEqual({ revision: 0 });
		// Without audit, nothing is recorded.
		await store.configureScope('zed', { weight: 2000 });
		expect((await changes(namespace)).map((row) => [row.kind, row.target, row.action])).toEqual([
			['scope', 'acme', 'configure'],
			['scope', 'acme', 'configure'],
			['constraint', 'host:a', 'configure'],
		]);
		await expect(store.configureScope('acme', {}, { actor: ' ', reason: 'x' })).rejects.toThrow(TypeError);
	});

	it('drains a host by ID so it claims nothing more', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'acme', 2);
		const host = await store.register('h', [identity(Work)], Engine.id, { activations: 1, activities: 4 }, 60_000);
		expect(await store.drainHost('h', who)).toEqual({ generation: host.generation });
		// A drained generation may not claim.
		await expect(store.takeBatch(host, [identity(Work)], { limit: 4 })).rejects.toMatchObject({ code: 'stale_claim' });
		await expect(store.drainHost('missing', who)).rejects.toMatchObject({ code: 'not_found' });
		expect((await changes(namespace))[0]).toMatchObject({ kind: 'host', target: 'h', action: 'drain' });
	});

	it('runs an ended root run again as a new run and keeps the old one', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const [ref] = await admit(store, 'acme', 1);
		await expect(store.rerun(ref!, who)).rejects.toMatchObject({ code: 'control_closed' });
		const host = await store.register('h', [identity(Work)], Engine.id, { activations: 1, activities: 4 }, 60_000);
		const [job] = await store.takeBatch(host, [identity(Work)], { limit: 1 });
		await store.complete(job!, done, 'permanent');
		expect((await store.get(ref!)).state).toBe('completed');

		const next = await store.rerun(ref!, who);
		expect(next.id).not.toBe(ref!.id);
		expect(next.scope).toBe('acme');
		expect(['ready', 'waiting']).toContain((await store.get(next)).state);
		expect((await store.get(ref!)).state).toBe('completed');
		const [entry] = await audit(namespace, ref!.id);
		expect(entry!.action).toBe('rerun');
		expect(entry!.reason).toContain(next.id);
	});

	it('moves a ready job to another band, so it no longer waits behind its old leaf', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const inspector = postgres.inspector({ database: sql, namespace });
		const refs = await admit(store, 'acme', 5);
		const late = refs.at(-1);
		const job = (await inspector.inspect(late!)).jobs[0]!.id;
		expect(await store.promote(late!, job, 1, who)).toEqual({ leaf: 'band:1/acme' });
		const host = await store.register('h', [identity(Work)], Engine.id, { activations: 1, activities: 4 }, 60_000);
		// Band 1 has 16 times the weight of band 3, so the promoted job is among the first two picks, not the fifth.
		const taken = await store.takeBatch(host, [identity(Work)], { limit: 2 });
		expect(taken.map((item) => item.ref.id)).toContain(late!.id);
		await expect(store.promote(late!, job, 2, who)).rejects.toMatchObject({ code: 'control_closed' });
		expect((await audit(namespace, late!.id)).map((row) => row.action)).toEqual(['promote:1']);
	});

	it('links each cancelled run to the operator and batch without auditing a dry run', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		const refs = await admit(store, 'sales', 2);
		const options = { ...who, limit: 2 };
		await store.cancelWhere({ scope: 'sales' }, { ...options, dryRun: true });
		expect(await changes(namespace)).toEqual([]);
		for (const ref of refs) expect(await audit(namespace, ref.id)).toEqual([]);

		await store.cancelWhere({ scope: 'sales' }, options);
		const [summary] = await changes(namespace);
		const batch = summary!.detail['batch'];
		expect(typeof batch).toBe('string');
		for (const ref of refs) {
			const rows = await sql`
				select actor, reason, action from utils_workflow.audit
				where namespace = ${namespace} and run = ${ref.id}`;
			expect([...rows]).toEqual([{ ...who, action: `cancel:${batch}` }]);
		}
		expect((await store.cancelWhere({ scope: 'sales' }, options)).cancelled).toBe(0);
	});

	it('cancels at most the limit of matching runs, and only counts in a dry run', async () => {
		const namespace = crypto.randomUUID();
		await using store = open(namespace);
		await admit(store, 'acme/sales', 3);
		await admit(store, 'acme', 1);
		await admit(store, 'acmeco', 2);
		const options = { ...who, limit: 2 };
		expect(await store.cancelWhere({ scope: 'acme' }, { ...options, dryRun: true })).toEqual({
			matched: 4,
			cancelled: 0,
			late: 0,
			more: true,
		});
		expect(await store.cancelWhere({ scope: 'acme' }, options)).toEqual({
			matched: 4,
			cancelled: 2,
			late: 0,
			more: true,
		});
		expect(await store.cancelWhere({ scope: 'acme' }, { ...options, limit: 10 })).toEqual({
			matched: 2,
			cancelled: 2,
			late: 0,
			more: false,
		});
		// `acmeco` is not under `acme`.
		const left = await postgres.inspector({ database: sql, namespace }).queue({ scope: 'acmeco' });
		expect(left.items.length).toBe(2);
		await expect(store.cancelWhere({ scope: '' }, { ...who, limit: 1001 })).rejects.toThrow(RangeError);
		expect((await changes(namespace)).map((row) => row.detail['cancelled'])).toEqual([2, 2]);
	});
});
