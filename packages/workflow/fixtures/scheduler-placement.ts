import * as codecs from '@okikio/schema/codec';
import { expect } from '@std/expect';
import { it } from 'node:test';
import * as context from '@okikio/context';
import * as failures from '@okikio/result/failure';
import * as history from '../history.ts';
import * as workflow from '../mod.ts';
import {
	activity,
	AnySchema,
	cloneDispatch,
	engine,
	placement,
	program,
	schema,
	StringSchema,
} from './scheduler-fixture.ts';

/** Register the scheduler placement cases in the parent suite. */
export function registerCases() {
	it('uses ordered placement preferences and falls back only to explicitly allowed engines', async () => {
		const Preferred = engine('scheduler-preferred');
		const Allowed = engine('scheduler-allowed');
		const Activity = activity(
			'placement',
			placement(
				{ engine: Preferred, mode: 'preferred' },
				{ engine: Allowed, mode: 'allowed' },
			),
		);
		await using parent = context.create({ id: 'scheduler-placement', clock: new context.TestClock() });
		const setup = await program(parent, Activity, function* () {
			return yield* workflow.activity<string, never>(Activity, 'value');
		}, StringSchema);
		await using workflowCtx = setup.ctx;
		await using scheduler = workflow.scheduler();
		const used: string[] = [];
		await using fallback = await scheduler.register({
			engine: Allowed,
			hostId: 'allowed-host',
			provider: {
				activities: [Activity],
				async run() {
					used.push('allowed');
					return workflow.success('allowed');
				},
			},
		});
		void fallback;
		expect(await workflow.run({ ctx: workflowCtx, implementation: setup.implementation, scheduler })).toBe('allowed');
		expect(used).toEqual(['allowed']);
	});

	it('persists only serializable activity job state and replays a declared failure without a live engine', async () => {
		const Engine = engine('scheduler-durable-job');
		const Blocked = failures.define({
			id: 'scheduler.blocked',
			description: 'The activity is blocked.',
			data: codecs.identity(schema((value) => {
				if (typeof value !== 'object' || value === null || (value as { code?: unknown }).code !== 'blocked') {
					throw new TypeError('Expected blocked failure data.');
				}
				return { code: 'blocked' as const };
			})),
		});
		const base = activity('durable-job', placement({ engine: Engine, mode: 'required' }));
		const Activity = Object.freeze(
			{ ...base, failures: Object.freeze([Blocked]) } satisfies workflow.ActivityReference,
		);
		const definition = workflow.define({
			id: 'scheduler-test.durable-job',
			version: '1',
			input: codecs.identity(AnySchema),
			result: codecs.identity(StringSchema),
			activities: [Activity],
		});
		const implementation = workflow.implement(definition, function* () {
			try {
				yield* workflow.activity(Activity, { source: 'durable' });
				return 'unexpected';
			} catch (error) {
				if (failures.isOccurrence(error) && error.definition === Blocked) {
					return (error.data as { readonly code: 'blocked' }).code;
				}
				throw error;
			}
		});
		await using parent = context.create({ id: 'scheduler-durable-job' });
		const jobs = cloneDispatch();
		await using records = history.memory({ maximumEntries: 8 });
		const runId = 'durable-run';
		let providerCalls = 0;

		await using firstCtx = await workflow.context({ definition, runId, input: {}, ctx: parent });
		await using first = workflow.scheduler({ activityDispatch: jobs, history: records });
		await using registration = await first.register({
			engine: Engine,
			hostId: 'durable-host',
			provider: {
				activities: [Activity],
				async run() {
					providerCalls += 1;
					return workflow.failed(await failures.create(Blocked, { data: { code: 'blocked' } }));
				},
			},
		});
		void registration;
		expect(await workflow.run({ ctx: firstCtx, implementation, scheduler: first })).toBe('blocked');
		expect(providerCalls).toBe(1);

		const snapshot = records.inspect(runId);
		expect(snapshot.entries).toHaveLength(1);
		const cloned = structuredClone(snapshot);
		expect(cloned.entries).toHaveLength(1);
		expect(snapshot.entries[0]?.completion).toMatchObject({
			type: 'failure',
			failure: { kind: 'occurrence', value: { id: Blocked.id, data: { code: 'blocked' } } },
		});

		// A second Scheduler can replay the terminal job from the queue without a
		// live engine registration because the persisted value contains only data.
		await using replayCtx = await workflow.context({ definition, runId, input: {}, ctx: parent });
		await using replay = workflow.scheduler({ activityDispatch: jobs });
		expect(await workflow.run({ ctx: replayCtx, implementation, scheduler: replay })).toBe('blocked');
		expect(providerCalls).toBe(1);
	});

	it('waits for an unavailable required engine only until the owning workflow context is cancelled', async () => {
		const Required = engine('scheduler-required-missing');
		const Activity = activity('missing-placement', placement({ engine: Required, mode: 'required' }));
		await using parent = context.create({ id: 'scheduler-missing', clock: new context.TestClock() });
		const setup = await program(parent, Activity, function* () {
			return yield* workflow.activity<unknown, never>(Activity, 'value');
		});
		await using workflowCtx = setup.ctx;
		await using scheduler = workflow.scheduler();
		const pending = workflow.run({ ctx: workflowCtx, implementation: setup.implementation, scheduler });
		await Promise.resolve();
		context.cancel(parent, 'no engine will arrive');
		await expect(pending).rejects.toBeInstanceOf(workflow.CancelledError);
	});
}
