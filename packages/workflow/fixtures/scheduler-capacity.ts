import { expect } from '@std/expect';
import { it } from 'node:test';
import * as context from '@okikio/context';
import * as resilience from '@okikio/capability/resilience';
import * as workflow from '../mod.ts';
import { placement as location } from '../mod.ts';
import { activity, deferred, engine, placement, program, StringSchema } from './scheduler-fixture.ts';

/** Register the scheduler capacity cases in the parent suite. */
export function registerCases() {
	it('does not exceed registered engine capacity while parallel workflow branches wait', async () => {
		const Engine = engine('scheduler-capacity');
		const Activity = activity('capacity', placement({ engine: Engine, mode: 'required' }));
		await using parent = context.create({ id: 'scheduler-capacity', clock: new context.TestClock() });
		const setup = await program(parent, Activity, function* () {
			return yield* workflow.parallel({
				first: workflow.activity<string, never>(Activity, 'first'),
				second: workflow.activity<string, never>(Activity, 'second'),
			});
		});
		await using workflowCtx = setup.ctx;
		await using scheduler = workflow.scheduler();
		const firstStarted = deferred();
		const releaseFirst = deferred();
		let active = 0;
		let maximum = 0;
		const started: string[] = [];
		await using registration = await scheduler.register({
			engine: Engine,
			hostId: 'capacity-host',
			capacity: 1,
			provider: {
				activities: [Activity],
				async run(_ctx, attempt) {
					active += 1;
					maximum = Math.max(maximum, active);
					started.push(String(attempt.input));
					// Hold whichever branch enters first. Parallel branches have no required start order.
					if (started.length === 1) {
						firstStarted.resolve();
						await releaseFirst.promise;
					}
					active -= 1;
					return workflow.success(attempt.input);
				},
			},
		});
		void registration;

		const pending = workflow.run({ ctx: workflowCtx, implementation: setup.implementation, scheduler });
		try {
			await firstStarted.promise;
			await Promise.resolve();
			expect(started).toHaveLength(1);
			expect(registration.capacity).toMatchObject({ maximum: 1, active: 1, available: 0 });
		} finally {
			// Release and join work even when an assertion fails, before disposing its scheduler.
			releaseFirst.resolve();
			await pending;
		}
		expect(await pending).toEqual({ first: 'first', second: 'second' });
		expect(started.toSorted()).toEqual(['first', 'second']);
		expect(maximum).toBe(1);
	});

	it('carries authored required placement through the public scheduler into queue admission', async () => {
		const Engine = engine('scheduler-location');
		const Activity = activity('location', placement({ engine: Engine, mode: 'required' }));
		await using parent = context.create({ id: 'scheduler-location' });
		const setup = await program(parent, Activity, function* () {
			return yield* workflow.activity<string, never>(Activity, 'value', {
				location: location.within({ id: 'pod', generation: 1 }),
			});
		}, StringSchema);
		await using workflowCtx = setup.ctx;
		await using scheduler = workflow.scheduler();
		let rejectedCalls = 0;
		await using _wrong = await scheduler.register({
			engine: Engine,
			hostId: 'wrong',
			capacity: 1,
			compute: { id: 'outside' },
			provider: {
				activities: [Activity],
				async run() {
					rejectedCalls++;
					return workflow.success('wrong');
				},
			},
		});
		await using _right = await scheduler.register({
			engine: Engine,
			hostId: 'right',
			capacity: 1,
			compute: { id: 'thread', parent: 'pod', ancestors: [{ id: 'pod', generation: 1 }] },
			provider: {
				activities: [Activity],
				async run() {
					return workflow.success('right');
				},
			},
		});
		expect(await workflow.run({ ctx: workflowCtx, implementation: setup.implementation, scheduler })).toBe('right');
		expect(rejectedCalls).toBe(0);
	});

	it('snapshots engine registration policy and provider behavior at registration time', async () => {
		const Engine = engine('scheduler-registration-snapshot');
		const Activity = activity('registration-snapshot', placement({ engine: Engine, mode: 'required' }));
		await using parent = context.create({ id: 'scheduler-registration-snapshot' });
		const setup = await program(parent, Activity, function* () {
			return yield* workflow.activity<string, never>(Activity, 'value', { affinity: { region: 'east' } });
		}, StringSchema);
		await using workflowCtx = setup.ctx;
		await using scheduler = workflow.scheduler();
		const affinity: Record<string, string> = { region: 'east' };
		const activities: workflow.ActivityReference[] = [Activity];
		let originalCalls = 0;
		let replacementCalls = 0;
		const provider = {
			activities,
			async run(_ctx: context.Context, attempt: workflow.ActivityAttemptType) {
				originalCalls += 1;
				return workflow.success(attempt.input);
			},
		};
		await using registration = await scheduler.register({
			engine: Engine,
			hostId: 'snapshot-host',
			affinity,
			provider,
		});
		void registration;

		affinity.region = 'west';
		activities.length = 0;
		provider.run = async () => {
			replacementCalls += 1;
			return workflow.success('replacement');
		};

		expect(registration.affinity).toEqual({ region: 'east' });
		expect(registration.activities).toEqual([Activity]);
		expect(await workflow.run({ ctx: workflowCtx, implementation: setup.implementation, scheduler })).toBe('value');
		expect(originalCalls).toBe(1);
		expect(replacementCalls).toBe(0);
	});

	it('rejects accessor-backed engine registration and provider metadata without invoking getters', async () => {
		const Engine = engine('scheduler-registration-accessor');
		const Activity = activity('registration-accessor', placement({ engine: Engine, mode: 'required' }));
		await using scheduler = workflow.scheduler();
		let optionReads = 0;
		const options = Object.create(null) as Record<string, unknown>;
		Object.defineProperty(options, 'engine', {
			enumerable: true,
			get() {
				optionReads += 1;
				return Engine;
			},
		});
		await expect(scheduler.register(options as unknown as workflow.EngineRegistrationOptions)).rejects.toThrow(
			TypeError,
		);
		expect(optionReads).toBe(0);

		let providerReads = 0;
		const provider = Object.create(null) as Record<string, unknown>;
		Object.defineProperty(provider, 'activities', {
			enumerable: true,
			get() {
				providerReads += 1;
				return [Activity];
			},
		});
		Object.defineProperty(provider, 'run', { enumerable: true, value: async () => workflow.success('value') });
		await expect(
			scheduler.register({
				engine: Engine,
				hostId: 'accessor-host',
				provider: provider as unknown as workflow.EngineProvider,
			}),
		).rejects.toThrow(TypeError);
		expect(providerReads).toBe(0);
	});

	it('renews the exact queue claim when a provider heartbeat crosses the original lease expiry', async () => {
		const clock = new context.TestClock();
		const Engine = engine('scheduler-heartbeat');
		const Activity = activity('heartbeat', placement({ engine: Engine, mode: 'required' }));
		await using parent = context.create({ id: 'scheduler-heartbeat', clock });
		const setup = await program(parent, Activity, function* () {
			return yield* workflow.activity<string, never>(Activity, 'value');
		}, StringSchema);
		await using workflowCtx = setup.ctx;
		await using scheduler = workflow.scheduler({ clock, claimDuration: { seconds: 5 } });
		await using registration = await scheduler.register({
			engine: Engine,
			hostId: 'heartbeat-host',
			provider: {
				activities: [Activity],
				async run(_ctx, attempt, control) {
					clock.advance({ seconds: 4 });
					await control.heartbeat({ phase: 'alive' });
					clock.advance({ seconds: 2 });
					return workflow.success(attempt.input);
				},
			},
		});
		void registration;
		expect(await workflow.run({ ctx: workflowCtx, implementation: setup.implementation, scheduler })).toBe('value');
	});

	it('fences a late host generation and retries the logical job on the replacement generation', async () => {
		const Engine = engine('scheduler-generation');
		const Activity = activity('generation', placement({ engine: Engine, mode: 'required' }), [
			resilience.retry({
				maximumAttempts: 2,
				initialDelay: { milliseconds: 1 },
				maximumDelay: { milliseconds: 1 },
				jitter: false,
			}),
		]);
		await using parent = context.create({ id: 'scheduler-generation' });
		const setup = await program(parent, Activity, function* () {
			return yield* workflow.activity<string, never>(Activity, 'value');
		}, StringSchema);
		await using workflowCtx = setup.ctx;
		await using scheduler = workflow.scheduler({ claimDuration: { seconds: 5 } });
		const firstStarted = deferred();
		const releaseFirst = deferred();
		const attempts: Array<Readonly<{ generation: number; attempt: number }>> = [];
		await using first = await scheduler.register({
			engine: Engine,
			hostId: 'same-host',
			provider: {
				activities: [Activity],
				async run(_ctx, attempt) {
					attempts.push({ generation: attempt.generation, attempt: attempt.attempt });
					firstStarted.resolve();
					await releaseFirst.promise;
					return workflow.success('stale');
				},
			},
		});
		const pending = workflow.run({ ctx: workflowCtx, implementation: setup.implementation, scheduler });
		await firstStarted.promise;
		await using second = await scheduler.register({
			engine: Engine,
			hostId: 'same-host',
			provider: {
				activities: [Activity],
				async run(_ctx, attempt) {
					attempts.push({ generation: attempt.generation, attempt: attempt.attempt });
					return workflow.success('replacement');
				},
			},
		});
		expect(second.generation).toBe(first.generation + 1);
		releaseFirst.resolve();
		expect(await pending).toBe('replacement');
		expect(attempts).toEqual([
			{ generation: first.generation, attempt: 1 },
			{ generation: second.generation, attempt: 2 },
		]);
	});

	for (const completion of ['resolve', 'reject', 'throw-undefined'] as const) {
		it(
			`joins a fenced attempt's ${completion} cancellation hook before provider disposal`,
			{ timeout: 10_000 },
			async (test) => {
				const Engine = engine(`scheduler-cancel-hook-${completion}`);
				const Activity = activity(`cancel-hook-${completion}`, placement({ engine: Engine, mode: 'required' }));
				await using parent = context.create({ id: `scheduler-cancel-hook-${completion}` });
				const setup = await program(parent, Activity, function* () {
					return yield* workflow.activity<string, never>(Activity, 'value');
				}, StringSchema);
				await using workflowCtx = setup.ctx;
				await using scheduler = workflow.scheduler();
				const entered = Promise.withResolvers<void>();
				const runGate = Promise.withResolvers<void>();
				const runFinished = Promise.withResolvers<void>();
				const cancelEntered = Promise.withResolvers<void>();
				const cancelGate = Promise.withResolvers<void>();
				const failure = completion === 'throw-undefined' ? undefined : new Error('cancel hook failed');
				const order: string[] = [];
				let cancellations = 0;
				let runStarted = false;
				const abort = () => {
					entered.resolve();
					cancelEntered.resolve();
					runGate.resolve();
					cancelGate.resolve();
				};
				test.signal.addEventListener('abort', abort, { once: true });
				const provider: workflow.EngineProvider & AsyncDisposable = {
					activities: [Activity],
					async run() {
						runStarted = true;
						entered.resolve();
						try {
							await runGate.promise;
							return workflow.success('stale');
						} finally {
							runFinished.resolve();
						}
					},
					cancel() {
						cancellations += 1;
						order.push('cancel-start');
						cancelEntered.resolve();
						if (completion === 'throw-undefined') throw undefined;
						return cancelGate.promise.then(() => {
							order.push('cancel-finish');
							if (completion === 'reject') throw failure;
						});
					},
					[Symbol.asyncDispose]() {
						order.push('dispose');
						return Promise.resolve();
					},
				};
				const first = await scheduler.register({
					engine: Engine,
					hostId: 'same-host',
					disposeProvider: true,
					provider,
				});
				const pending = workflow.run({ ctx: workflowCtx, implementation: setup.implementation, scheduler }).then(
					(value) => ({ type: 'success' as const, value }),
					(reason: unknown) => ({ type: 'rejected' as const, reason }),
				);
				let closing:
					| Promise<Readonly<{ type: 'closed' }> | Readonly<{ type: 'rejected'; reason: unknown }>>
					| undefined;
				try {
					await entered.promise;
					test.signal.throwIfAborted();
					await using replacement = await scheduler.register({
						engine: Engine,
						hostId: 'same-host',
						provider: {
							activities: [Activity],
							async run() {
								return workflow.success('replacement');
							},
						},
					});
					void replacement;
					await cancelEntered.promise;
					test.signal.throwIfAborted();
					// The old run remains gated: fencing must free capacity independently
					// of both that run and the owned cancellation hook.
					expect(await pending).toEqual({ type: 'success', value: 'replacement' });
					const shutdown = Promise.resolve(first[Symbol.asyncDispose]()).then(
						() => ({ type: 'closed' as const }),
						(reason: unknown) => ({ type: 'rejected' as const, reason }),
					);
					closing = shutdown;
					cancelGate.resolve();
					const result = await shutdown;
					if (completion === 'resolve') expect(result).toEqual({ type: 'closed' });
					else {
						expect(result.type).toBe('rejected');
						if (result.type !== 'rejected') throw new Error('Cancellation cleanup failure was lost.');
						expect(result.reason).toBeInstanceOf(AggregateError);
						if (!(result.reason instanceof AggregateError)) throw result.reason;
						expect(result.reason.errors).toEqual([failure]);
					}
					expect(cancellations).toBe(1);
					expect(order).toEqual(
						completion === 'throw-undefined'
							? ['cancel-start', 'dispose']
							: ['cancel-start', 'cancel-finish', 'dispose'],
					);
				} finally {
					test.signal.removeEventListener('abort', abort);
					cancelGate.resolve();
					runGate.resolve();
					if (runStarted) await runFinished.promise;
					await pending;
					await closing;
					await first[Symbol.asyncDispose]();
				}
			},
		);
	}
}
