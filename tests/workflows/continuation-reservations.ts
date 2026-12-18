import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as execution from '@okikio/workflow/execution';
import { Engine, Finalizer, Immediate, Policy } from './scenarios/continuation.ts';
import { input, sql } from './continuation-fixture.ts';

/** Register the continuation reservations cases in the parent suite. */
export function registerCases() {
	it('reserves the full finite chain and rejects configured finalizers before rollover', async () => {
		const namespace = crypto.randomUUID();
		await using store = postgres.open({ database: sql, namespace, notifications: false });
		const constrained = workflow.PolicySchema.parse({ ...Policy, limits: { ...Policy.limits, reservedSuccessors: 1 } });
		await expect(
			workflow.client({ store, policy: constrained }).trigger(Immediate, input, { scope: 'test', key: 'capacity' }),
		)
			.rejects.toMatchObject({ code: 'admission_capacity' });
		const policy = workflow.PolicySchema.parse({
			...Policy,
			finalizers: [{
				roots: [Immediate],
				activity: Finalizer,
				maxAttempts: 1,
				deadlineMs: 1000,
				retry: 'never',
				delay: { initialMs: 10, maximumMs: 10 },
			}],
		});
		const ref = await workflow.client({ store, policy }).trigger(Immediate, input, { scope: 'test', key: 'finalizer' });
		const host = await store.register(`finalizer:${namespace}`, [execution.identity(Immediate)], Engine.id, {
			activations: 1,
			activities: 1,
		}, 30_000);
		const activation = (await store.activate(host, [execution.identity(Immediate)]))!;
		await expect(store.continue!(activation, {
			path: '0:',
			fingerprint: 'finalizer-rejection',
			input: execution.encode({ ...input, cursor: 1 }, 4096),
		}, 1)).rejects.toMatchObject({ code: 'continuation_finalizer' });
		expect(
			(await sql`select state,continuation,continued_to from utils_workflow.runs where namespace=${namespace} and id=${ref.id}`)[
				0
			],
		)
			.toMatchObject({ state: 'advancing', continuation: null, continued_to: null });
		await store.leave(host);
	});
}
