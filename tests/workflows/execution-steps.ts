/** Force cold replay across a real committed answer and a later event. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { address, fingerprint, identity } from '@okikio/workflow/execution';
import { noop } from '@okikio/telemetry/instrument';
import { advance } from '../../packages/workflow/advance.ts';
import { sql } from './execution-fixture.ts';
import { Approved, Engine } from './scenarios/events.ts';
import { Policy, Program } from './scenarios/execution.ts';

/** No activity worker is registered. A queued request would never complete. */
export function registerCases() {
	for (
		const scenario of [
			'resume',
			'lost reply',
			'normalized',
			'different input',
			'missing policy',
			'bad result',
			'throw',
		] as const
	) {
		it('checks durable local reads on ' + scenario, async () => {
			await using store = postgres.open({ database: sql, namespace: crypto.randomUUID(), notifications: false });
			const policy = scenario === 'missing policy' ? Policy : workflow.PolicySchema.parse({
				...Policy,
				workflows: [{ definition: Program, maxInstructions: 100, requires: ['workflow.steps'] }],
			});
			const client = store.jobs(policy);
			let calls = 0;
			let input = 3;
			const Read = {
				id: 'double',
				version: '1',
				input: schema.number(),
				result: scenario === 'normalized' ? schema.define((raw) => schema.number().parse(raw) + 1) : schema.number(),
				run(value: number) {
					calls++;
					if (scenario === 'throw') throw new Error('read failed');
					if (scenario === 'bad result') return NaN;
					return value * 2;
				},
			};
			const program = workflow.handler(Program, function* () {
				const first = yield* workflow.step(Read, input, { key: 'first' });
				yield* workflow.wait({ event: Approved, key: 'open' });
				return [first, yield* workflow.step(Read, first, { key: 'second' })];
			});
			const host = await store.register(
				'reader',
				[identity(Program)],
				Engine.id,
				{ activations: 1, activities: 1 },
				60000,
			);
			try {
				const ref = await client.submit(Program, { mode: 'events' }, { scope: 'steps', key: 'read' });
				const programs = new Map<string, workflow.WorkflowImplementation>([[address(ref.definition), program]]);
				const policies = new Set([await fingerprint(policy)]);
				const capabilities = new Set(store.capabilities);
				const first = await store.activate(host, [identity(Program)]);
				if (scenario === 'lost reply') {
					// Lose only the response. The real PostgreSQL transaction has already committed.
					const write = store.instruction;
					store.instruction = async function (...args) {
						await write.apply(store, args);
						throw new Error('lost reply');
					};
					await expect(advance(first!, programs, capabilities, policies, store, noop)).rejects.toThrow('lost reply');
					store.instruction = write;
					expect((await client.get(Program, ref)).state).toBe('advancing');
					// Re-read the same claim from scratch. A saved answer must bypass run.
				}
				await advance(first!, programs, capabilities, policies, store, noop);
				const snapshot = await client.get(Program, ref);
				if (scenario === 'missing policy') {
					expect(snapshot).toMatchObject({ state: 'blocked', reason: 'step_binding' });
					expect(calls).toBe(0);
					return;
				}
				if (scenario === 'bad result' || scenario === 'throw') {
					expect(snapshot.state).toBe('failed');
					expect(calls).toBe(1);
					return;
				}
				expect(snapshot.state).toBe('waiting');
				expect(calls).toBe(1);
				if (scenario === 'different input') input++;
				await client.send(ref, Approved, '1', { key: 'open' });
				const next = await store.activate(host, [identity(Program)]);
				expect((await store.readSteps!(next!)).map((row) => row.type)).toEqual(['step', 'wait-event']);
				await advance(next!, programs, capabilities, policies, store, noop);
				if (scenario === 'different input') {
					expect(await client.get(Program, ref)).toMatchObject({ state: 'blocked', reason: 'replay_conflict' });
					expect(calls).toBe(1);
					return;
				}
				expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(2000) })).toEqual(
					scenario === 'normalized' ? [7, 15] : [6, 12],
				);
				expect(calls).toBe(2);
			} finally {
				await store.leave(host);
			}
		});
	}
}
