/** Competing writes share the same instruction and history budgets under the run lock. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { encode, identity } from '@okikio/workflow/execution';
import { sql } from './execution-fixture.ts';
import { Engine } from './scenarios/events.ts';
import { Policy, Program } from './scenarios/execution.ts';

/** Use the public storage entry point, including duplicate delivery after a full budget. */
export function registerCases() {
	for (const limit of ['instruction_limit', 'history_limit']) {
		it('serializes concurrent checkpoints at the ' + limit, async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace, notifications: false });
			const policy = workflow.PolicySchema.parse({
				...Policy,
				limits: { ...Policy.limits, historyBytes: limit === 'history_limit' ? 1500 : 65536 },
				claims: { ...Policy.claims, leaseMs: 30000 },
				workflows: [{
					definition: Program,
					maxInstructions: limit === 'instruction_limit' ? 1 : 10,
					requires: ['workflow.steps'],
				}],
			});
			const host = await store.register(
				'budget',
				[identity(Program)],
				Engine.id,
				{ activations: 1, activities: 1 },
				60000,
			);
			try {
				await store.jobs(policy).submit(Program, { mode: 'events' }, { scope: 'steps', key: 'budget' });
				const activation = (await store.activate(host, [identity(Program)]))!;
				expect(await store.readSteps!(activation)).toEqual([]);
				const intents = [0, 1].map((id) => ({
					type: 'step' as const,
					path: String(id) + ':',
					fingerprint: 'page-' + id,
					input: encode(id, 64),
					answer: { type: 'success' as const, value: encode('x'.repeat(900), 1024) },
				}));
				const writes = await Promise.allSettled(
					intents.map((intent) => store.instruction(activation, intent, { park: false })),
				);
				expect(writes.filter((write) => write.status === 'fulfilled')).toHaveLength(1);
				expect(writes.find((write) => write.status === 'rejected')).toMatchObject({ reason: { code: limit } });
				const rows = await store.readSteps!(activation);
				expect(rows).toHaveLength(1);
				const original = intents.find((entry) => entry.path === rows[0]!.path)!;
				// The first committed answer wins, even when a duplicate proposes a new one.
				const retry = { ...original, answer: { type: 'success' as const, value: encode('replacement', 64) } };
				expect(await store.instruction(activation, retry)).toEqual(original.answer);
				await expect(store.instruction(activation, { ...retry, fingerprint: 'changed' })).rejects.toMatchObject({
					code: 'replay_conflict',
				});
				await expect(store.instruction({ ...activation, claim: { ...activation.claim } }, retry)).rejects.toMatchObject(
					{ code: 'claim_binding' },
				);
				await store.block(activation, 'test');
				await expect(store.instruction(activation, retry)).rejects.toMatchObject({ code: 'stale_claim' });
			} finally {
				await store.leave(host);
			}
		});
	}
}
