/** Drive one activation at a time so a replacement can change a later sibling before it is visited. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as activity from '@okikio/activity';
import * as postgres from '@okikio/storage/workflow/postgres';
import { noop } from '@okikio/telemetry/instrument';
import * as workflow from '@okikio/workflow';
import { address, fingerprint, identity } from '@okikio/workflow/execution';
import { advance } from '../../packages/workflow/advance.ts';
import { sql } from './execution-fixture.ts';
import { Approved, Engine } from './scenarios/events.ts';
import { Policy, Program, Work } from './scenarios/execution.ts';

/** Approving the first branch makes its write eligible on the second turn. */
function afterApproval(): workflow.WorkflowOperation<number> {
	return {
		*[Symbol.iterator]() {
			yield* workflow.wait({ event: Approved, key: 'approval' });
			return yield* activity.request(Work, { value: 42 });
		},
	};
}

const original = workflow.handler(Program, function* () {
	yield* workflow.parallel({ first: afterApproval(), second: workflow.sleep('PT1H', { key: 'original' }) });
	return [];
});
const changed = workflow.handler(Program, function* () {
	yield* workflow.parallel({ first: afterApproval(), second: workflow.sleep('PT1H', { key: 'replacement' }) });
	return [];
});

/** Keep a second claimant available throughout the turn. A blocked job row would still be a defect. */
export function registerCases() {
	it('publishes no activity when a later sibling changes its saved key', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const policy = workflow.PolicySchema.parse({ ...Policy, claims: { ...Policy.claims, leaseMs: 30000 } });
		const client = store.jobs(policy);
		const ref = await client.submit(Program, { mode: 'parallel' }, { scope: 'replay', key: 'order' });
		const host = await store.register(
			'decision',
			[identity(Program)],
			Engine.id,
			{ activations: 1, activities: 1 },
			60000,
		);
		const worker = await store.register(
			'competitor',
			[identity(Work)],
			Engine.id,
			{ activations: 1, activities: 1 },
			60000,
		);
		const capabilities = new Set(store.capabilities);
		const policies = new Set([await fingerprint(policy)]);
		const programs = new Map<string, workflow.WorkflowImplementation>([[address(ref.definition), original]]);
		try {
			const first = await store.activate(host, [identity(Program)]);
			await advance(first!, programs, capabilities, policies, store, noop);
			expect((await client.get(Program, ref)).state).toBe('waiting');
			await client.send(ref, Approved, 'yes', { key: 'approval' });
			programs.set(address(ref.definition), changed);
			const second = await store.activate(host, [identity(Program)]);
			await advance(second!, programs, capabilities, policies, store, noop);
			expect(await client.get(Program, ref)).toMatchObject({ state: 'blocked', reason: 'replay_conflict' });
			expect(await store.take(worker, [identity(Work)])).toBeUndefined();
			expect(await sql`select id from utils_workflow.jobs where namespace=${namespace}`).toHaveLength(0);
			expect(await sql`select path from utils_workflow.instructions where namespace=${namespace}`).toHaveLength(3);
		} finally {
			await store.leave(worker);
			await store.leave(host);
		}
	});
	it('rolls back an earlier activity when the last request cannot be saved', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const policy = workflow.PolicySchema.parse({ ...Policy, claims: { ...Policy.claims, leaseMs: 30000 } });
		const client = store.jobs(policy);
		const host = await store.register('publisher', [identity(Program), identity(Work)], Engine.id, {
			activations: 1,
			activities: 1,
		}, 60000);
		try {
			await client.submit(Program, { mode: 'parallel' }, { scope: 'replay', key: 'rollback' });
			const activation = (await store.activate(host, [identity(Program)]))!;
			const first: workflow.IntentType = {
				type: 'activity',
				path: '0:first',
				fingerprint: 'first',
				definition: identity(Work),
				input: { kind: 'value', value: { value: 1 } },
			};
			const last = { ...first, path: '1:last', definition: { ...identity(Work), id: 'unknown' } };
			await expect(store.publish!(activation, [first.path, last.path], [first, last])).rejects.toMatchObject({
				code: 'definition_policy',
			});
			expect(await sql`select id from utils_workflow.jobs where namespace=${namespace}`).toHaveLength(0);
			expect(await store.readSteps!(activation)).toEqual([]);
			await store.block(activation, 'fixture');
			await expect(store.publish!(activation, [first.path], [first])).rejects.toMatchObject({ code: 'stale_claim' });
		} finally {
			await store.leave(host);
		}
	});
}
