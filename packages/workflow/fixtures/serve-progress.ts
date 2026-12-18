import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import * as effects from '@okikio/capability/effect';
import * as telemetry from '@okikio/telemetry';
import * as instrument from '@okikio/telemetry/instrument';
import { ProgressEffect } from '@okikio/task';
import * as workflow from '@okikio/workflow';
import { claimed, Engine, Policy, queue, Work } from './serve-fixture.ts';

/** Register the serve progress cases in the parent suite. */
export function registerCases() {
	describe('durable worker progress', () => {
		it('saves only the newest progress, before the result, and sends each report to the trace', async () => {
			await using ctx = context.create({ id: 'progress-latest' });
			await using resources = resource.create(resource.implementations(), { ctx, host: {} });
			const order: string[] = [];
			const completed = Promise.withResolvers<void>();
			const job = claimed();
			const store = queue([job], []);
			let release!: () => void;
			const held = new Promise<void>((resolve) => release = resolve);
			store.report = async (_claim, encoded) => {
				const value = encoded.value as { completed: number };
				order.push(`report:${value.completed}`);
				// Hold the first write so later reports arrive while it is in flight.
				if (value.completed === 1) await held;
			};
			store.complete = async () => {
				order.push('complete');
				completed.resolve();
			};
			const reporter = telemetry.memory();
			const worker = await workflow.serve({
				store,
				workflows: [],
				activities: [{
					definition: Work,
					async invoke({ effect: emitter, ctx: activityCtx }) {
						for (let done = 1; done <= 3; done++) {
							await emitter!.emit(
								activityCtx as never,
								await effects.create(ProgressEffect, { completed: done, total: 3 }, { key: 'progress' }),
							);
						}
						release();
						return 'done';
					},
				}],
				engine: Engine,
				resources,
				policies: [Policy],
				hostId: 'host',
				shutdown: new AbortController().signal,
				capacity: { activations: 1, activities: 1, control: 1, finalizers: 1 },
				instrument: instrument.create({ reporter }),
			});
			try {
				await completed.promise;
				expect(order).toEqual(['report:1', 'report:3', 'complete']);
				const reports = reporter.records.filter((event) => event.name === 'progress.report');
				expect(reports.map((event) => event.fields.done)).toEqual([1, 2, 3]);
				expect(reports[0]!.fields).toMatchObject({ run: job.ref.id, total: 3 });
			} finally {
				release();
				await worker.drain();
			}
		});
	});
}
