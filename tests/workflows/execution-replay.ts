/** Drive one activation at a time so a replacement can change a later sibling before it is visited. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as activity from '@okikio/activity';
import * as postgres from '@okikio/storage/workflow/postgres';
import { noop } from '@okikio/telemetry/instrument';
import * as workflow from '@okikio/workflow';
import { address, fingerprint, identity } from '@okikio/workflow/execution';
import { LiveRuns } from '../../packages/workflow/replay/live.ts';
import { advance } from '../../packages/workflow/advance.ts';
import { sql, until } from './execution-fixture.ts';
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
	for (const replay of [false, true]) {
		it('resumes automatically unless forced to replay = ' + replay, async () => {
			await using store = postgres.open({ database: sql, namespace: crypto.randomUUID() });
			const client = store.jobs(Policy);
			let starts = 0;
			const program = workflow.handler(Program, function* () {
				starts++;
				yield* workflow.wait({ event: Approved, key: 'open' });
				return [1];
			});
			await using worker = await workflow.serve({
				store,
				engine: Engine,
				hostId: 'resume',
				workflows: [program],
				policies: [Policy],
				...(replay ? { resume: 'replay' as const } : {}),
				shutdown: new AbortController().signal,
			});
			const ref = await client.submit(Program, { mode: 'events' }, { scope: 'resume', key: 'first' });
			await until(async () => (await client.get(Program, ref)).state === 'waiting');
			await client.send(ref, Approved, '1', { key: 'open' });
			expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(5000) })).toEqual([1]);
			expect(starts).toBe(replay ? 2 : 1);
			expect(worker.state().slots.activations.capacity).toBe(1);
		});
	}

	for (const evict of [false, true]) {
		it('recovers across a map and named waits with generator eviction = ' + evict, async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace, notifications: false });
			const client = store.jobs(Policy);
			const starts: AbortSignal[] = [];
			const program = workflow.handler(Program, function* (ctx) {
				starts.push(ctx.signal);
				const first = yield* workflow.wait({ event: Approved, key: 'open' });
				const pages = yield* workflow.map(['a', 'b'], (key) => workflow.wait({ event: Approved, key }), {
					key: String,
					concurrency: 2,
				});
				const last = yield* workflow.wait({ event: Approved, key: 'close' });
				return [first, ...pages, last].map((answer) => answer.type === 'received' ? Number(answer.value) : -1);
			});
			const host = await store.register(
				'local',
				[identity(Program)],
				Engine.id,
				{ activations: 1, activities: 1 },
				60000,
			);
			const ref = await client.submit(Program, { mode: 'events' }, { scope: 'replay', key: 'first' });
			const programs = new Map<string, workflow.WorkflowImplementation>([[address(ref.definition), program]]);
			const capabilities = new Set(store.capabilities);
			const policies = new Set([await fingerprint(Policy)]);
			await using live = new LiveRuns(1);
			async function turn() {
				const claim = await store.activate(host, [identity(Program)]);
				await advance(claim!, programs, capabilities, policies, store, noop, live);
			}
			try {
				await turn();
				expect(starts[0]!.aborted).toBe(false);
				if (evict) {
					await client.submit(Program, { mode: 'events' }, { scope: 'replay', key: 'other' });
					await turn();
					expect(starts[0]!.aborted).toBe(true);
				}
				for (const [key, value] of [['open', '1'], ['b', '3'], ['a', '2'], ['close', '4']] as const) {
					await client.send(ref, Approved, value, { key });
					await turn();
				}
				expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(3000) })).toEqual([1, 2, 3, 4]);
				expect(starts).toHaveLength(evict ? 3 : 1);
				expect(starts.every((signal) => signal.aborted)).toBe(true);
			} finally {
				await store.leave(host);
			}
		});
	}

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
		await using live = new LiveRuns(1);
		const programs = new Map<string, workflow.WorkflowImplementation>([[address(ref.definition), original]]);
		try {
			const first = await store.activate(host, [identity(Program)]);
			await advance(first!, programs, capabilities, policies, store, noop, live);
			expect((await client.get(Program, ref)).state).toBe('waiting');
			await client.send(ref, Approved, 'yes', { key: 'approval' });
			programs.set(address(ref.definition), changed);
			const second = await store.activate(host, [identity(Program)]);
			await advance(second!, programs, capabilities, policies, store, noop, live);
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
