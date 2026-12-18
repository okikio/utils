import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import { fingerprint, identity } from '@okikio/workflow/execution';
import { Program, ProgramLive, Work, WorkLive } from './scenarios/execution.ts';
import { Engine } from './scenarios/events.ts';
import { open, policy, sql } from './fairness-fixture.ts';

/** Register the fairness routing cases in the parent suite. */
export function registerCases() {
	describe('accepted policy routing', () => {
		// The same id and version can still describe different limits. Match the complete policy.
		const changed = workflow.PolicySchema.parse({ ...policy, limits: { ...policy.limits, pendingRoots: 999 } });
		const definitions = [identity(Program), identity(Work)];
		const capacity = { activations: 1, activities: 2 };

		it('leaves work for a late compatible worker while a different policy makes progress', async () => {
			const namespace = crypto.randomUUID();
			await using store = open(namespace);
			const original = workflow.client({ store, policy });
			const other = workflow.client({ store, policy: changed });
			const run = await original.trigger(Program, { mode: 'parallel' }, { scope: 'old', key: 'run' });
			const job = await original.trigger(Work, { value: 7 }, { scope: 'old', key: 'job' });
			const canary = await other.trigger(Program, { mode: 'parallel' }, { scope: 'new', key: 'run' });
			await using ctx = context.create({ id: 'policies' });
			await using resources = resource.create(resource.implementations(), { ctx, host: {} });
			const start = (hostId: string, policies: workflow.PolicyType[]) =>
				workflow.serve({
					store,
					resources,
					engine: Engine,
					workflows: [ProgramLive],
					activities: [WorkLive],
					policies,
					hostId,
					shutdown: new AbortController().signal,
					pollIntervalMs: 20,
					capacity: { ...capacity, finalizers: 1, control: 1 },
				});
			await using _newer = await start('new', [changed]);
			const wait = { signal: AbortSignal.timeout(10_000), intervalMs: 20 };
			expect(await other.wait(Program, canary, wait)).toEqual([1, 2]);
			expect((await original.get(Program, run)).state).toBe('ready');
			const inspector = postgres.inspector({ database: sql, namespace });
			const pending = (await inspector.inspect(job)).jobs[0]!;
			expect(pending.state).toBe('ready');
			const explanation = await inspector.explain(job, pending.id);
			expect(explanation.checks.find((check) => check.check === 'lane')?.passed).toBe(false);
			await using _compatible = await start('compatible', [changed, policy]);
			expect(await original.wait(Work, job, wait)).toBe(7);
			expect(await original.wait(Program, run, wait)).toEqual([1, 2]);
		});

		it('skips older jobs in the same queue and sleeps when only other policies have work', async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({
				database: sql,
				namespace,
				notifications: false,
				fairness: { every: 1, ageLimitMs: 0 },
			});
			const original = workflow.client({ store, policy });
			const other = workflow.client({ store, policy: changed });
			const ref = await original.trigger(Work, { value: 1 }, { scope: 'tenant', key: 'first' });
			await original.trigger(Program, { mode: 'parallel' }, { scope: 'tenant', key: 'waiting' });
			const hashes = [await fingerprint(changed)];
			const host = await store.register('new', definitions, Engine.id, capacity, 60_000, { policyHashes: hashes });
			const next = (policyHashes: string[]) =>
				store.next!({ workflows: [identity(Program)], activities: [identity(Work)], finalizers: [], policyHashes });
			expect(await next(hashes)).toBeUndefined();
			expect(await next([])).toBeUndefined();
			const inspector = postgres.inspector({ database: sql, namespace });
			const job = (await inspector.inspect(ref)).jobs[0]!.id;
			const lane = async () =>
				(await inspector.explain(ref, job)).checks.find((entry) => entry.check === 'lane')!.passed;
			expect(await lane()).toBe(false);
			const second = await other.trigger(Work, { value: 2 }, { scope: 'tenant', key: 'second' });
			expect(await next(hashes)).toBe(0);
			const batch = await store.takeBatch(host, [identity(Work)], { limit: 2, wait: false });
			expect(batch.map((item) => item.ref.id)).toEqual([second.id]);
			// A root activity gets its admission fingerprint directly from the accepted run.
			const [accepted] = await sql`select fingerprint from utils_workflow.runs
			where namespace = ${namespace} and id = ${second.id}`;
			expect(batch[0]!.fingerprint).toBe(accepted!.fingerprint);
			await store.register('both', definitions, Engine.id, capacity, 60_000, {
				policyHashes: [...hashes, await fingerprint(policy)],
			});
			expect(await lane()).toBe(true);
		});

		it('replaces the policy set on restart without spending an attempt on an incompatible job', async () => {
			await using store = postgres.open({
				database: sql,
				namespace: crypto.randomUUID(),
				notifications: false,
				fairness: { every: 1, ageLimitMs: 0 },
			});
			const client = workflow.client({ store, policy });
			const ref = await client.trigger(Work, { value: 1 }, { scope: 'tenant', key: 'job' });
			const register = (policyHashes: string[]) =>
				store.register('worker', definitions, Engine.id, capacity, 60_000, { policyHashes });
			const old = await register([await fingerprint(policy)]);
			const replacement = await register([await fingerprint(changed)]);
			await expect(store.take(old, [identity(Work)])).rejects.toMatchObject({ code: 'stale_claim' });
			expect(await store.take(replacement, [identity(Work)])).toBeUndefined();
			expect(await store.takeBatch(replacement, [identity(Work)], { limit: 2, wait: false })).toEqual([]);
			const empty = await register([]);
			expect(await store.take(empty, [identity(Work)])).toBeUndefined();
			const restored = await register([await fingerprint(policy)]);
			const job = await store.take(restored, [identity(Work)]);
			expect(job?.ref.id).toBe(ref.id);
			expect(job?.claim.sequence).toBe(1);
		});
	});
}
