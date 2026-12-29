/** A drained host may finish a read, but it cannot overwrite the next worker's answer. @module */
import { it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import { address, fingerprint, identity } from '@okikio/workflow/execution';
import { noop } from '@okikio/telemetry/instrument';
import { advance } from '../../packages/workflow/advance.ts';
import { sql, until } from './execution-fixture.ts';
import { Engine } from './scenarios/events.ts';
import { Policy, Program } from './scenarios/execution.ts';

/** Block page one. The other slot must commit pages two and three before page one can finish. */
export function registerCases() {
	for (const shape of ['map', 'parallel'] as const) {
		it('keeps committed siblings across a stale ' + shape + ' activation', async () => {
			const namespace = crypto.randomUUID();
			await using store = postgres.open({ database: sql, namespace, notifications: false });
			const policy = workflow.PolicySchema.parse({
				...Policy,
				workflows: [{ definition: Program, maxInstructions: 10, requires: ['workflow.steps', 'workflow.controls'] }],
			});
			const client = store.jobs(policy);
			const gate = Promise.withResolvers<void>();
			const calls = [0, 0, 0, 0];
			let active = 0;
			let peak = 0;
			const Page = {
				id: 'read.page',
				version: '1',
				input: schema.number(),
				result: schema.number(),
				async run(id: number) {
					calls[id] = calls[id]! + 1;
					active++;
					peak = Math.max(peak, active);
					try {
						if (id === 1 && calls[id] === 1) {
							await gate.promise;
							return -1;
						}
						return id;
					} finally {
						active--;
					}
				},
			};
			const program = workflow.handler(Program, function* () {
				if (shape === 'map') {
					return [...yield* workflow.map([1, 2, 3], (id) => workflow.step(Page, id), { key: String, concurrency: 2 })];
				}
				const pages = yield* workflow.parallel({
					one: workflow.step(Page, 1),
					two: workflow.step(Page, 2),
					three: workflow.step(Page, 3),
				}, { concurrency: 2 });
				return [pages.one, pages.two, pages.three];
			});
			const definitions = [identity(Program)];
			const host = await store.register('slow', definitions, Engine.id, { activations: 1, activities: 1 }, 60000);
			const ref = await client.submit(Program, { mode: 'events' }, { scope: 'read', key: shape });
			const programs = new Map<string, workflow.WorkflowImplementation>([[address(ref.definition), program]]);
			const policies = new Set([await fingerprint(policy)]);
			const capabilities = new Set(store.capabilities);
			const first = (await store.activate(host, definitions))!;
			const running = advance(first, programs, capabilities, policies, store, noop);
			try {
				await until(async () =>
					(await store.readSteps!(first)).filter((row) => row.type === 'step' && row.outcome !== null).length === 2
				);
				expect(peak).toBe(2);
				expect(active).toBe(1);
			} finally {
				await store.leave(host);
				gate.resolve();
				await running;
			}
			const replacement = await store.register(
				'replacement',
				definitions,
				Engine.id,
				{ activations: 1, activities: 1 },
				60000,
			);
			try {
				const next = await until(async () => {
					await store.recover(8);
					return await store.activate(replacement, definitions);
				});
				expect((await store.readSteps!(next)).filter((row) => row.type === 'step')).toHaveLength(2);
				await advance(next, programs, capabilities, policies, store, noop);
				expect(await client.wait(Program, ref, { signal: AbortSignal.timeout(2000) })).toEqual([1, 2, 3]);
				expect(calls).toEqual([0, 2, 1, 1]);
				expect(active).toBe(0);
			} finally {
				await store.leave(replacement);
			}
		});
	}
}
