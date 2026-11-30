import * as codec from '@okikio/schema/codec';
/**
 * Activity item admission and independently hosted executor lifecycles.
 *
 * The Scheduler admits durable items and waits for terminal results. Executors
 * claim matching items through the shared dispatch owner, so execution does not
 * depend on a provider callback retained by the Scheduler process.
 *
 * @module
 */
import * as context from '@okikio/context';
import * as failures from '@okikio/result/failure';
import * as faultCore from '@okikio/result/fault';
import * as record from '@okikio/collection/record';

import { freeze as freezeAffinity } from './affinity.ts';
import * as assert from './assert.ts';

import * as placement from './placement.ts';
import * as dispatch from './dispatch.ts';
import * as durable from './durable.ts';

import type {
	ActivityAttemptResultType,
	ActivityCommand,
	ActivityDispatch,
	ActivityJobResultType,
	ActivityJobType,
	ActivityReference,
	EngineRegistration,
	EngineRegistrationOptions,
	SchedulerOptions,
	WorkflowContext,
} from './types.ts';
import { executor } from './executor.ts';
export { executor } from './executor.ts';

/** Raised when a caller uses a Scheduler after its owned lifetime has ended. */
export class SchedulerClosedError extends Error {
	/** Original Scheduler shutdown reason. */
	readonly reason: unknown;

	/** Create one lifecycle error for work submitted after Scheduler shutdown. */
	constructor(reason?: unknown) {
		super('The workflow Scheduler is closed.', reason === undefined ? undefined : { cause: reason });
		this.name = 'SchedulerClosedError';
		this.reason = reason;
	}
}

/** Inputs used by the Scheduler-owned activity admission facade. */
export interface ActivityJobsOptions {
	/** Scheduler identity used to name its local Context. */
	readonly id: string;
	/** Borrowed clock for the scheduler's lifetime. */
	readonly clock: context.Clock;
	/** Store that owns saved item state and claim authority. */
	readonly dispatch: ActivityDispatch;
	/** Initial lifetime of an executor's claim on one item. */
	readonly claimDuration: Temporal.Duration;
	/** Whether scheduler shutdown closes the dispatch; otherwise it is borrowed. */
	readonly disposeDispatch: boolean;
}

/** Scheduler-side activity item admission and terminal result lookup. */
export class ActivityJobs implements AsyncDisposable {
	readonly #control: context.Owned;
	readonly #dispatch: ActivityDispatch;
	readonly #claimDuration: Temporal.Duration;
	readonly #disposeDispatch: boolean;
	readonly #executors = new Set<EngineRegistration>();
	#closed = false;
	#reason: unknown;
	#closePromise: Promise<void> | undefined;

	constructor(options: ActivityJobsOptions) {
		this.#control = context.create({ id: `${options.id}:activity-jobs`, clock: options.clock });
		this.#dispatch = options.dispatch;
		this.#claimDuration = options.claimDuration;
		this.#disposeDispatch = options.disposeDispatch;
	}

	/** Start one attached executor through the same dispatch path as an independent host. */
	async register(options: EngineRegistrationOptions): Promise<EngineRegistration> {
		this.#assertOpen();
		record.assert(options, 'engine registration options');
		const registration = await executor({
			...options,
			dispatch: this.#dispatch,
			ctx: this.#control,
			claimDuration: this.#claimDuration,
		});
		this.#executors.add(registration);
		return registration;
	}

	/** Admit one logical activity item and wait for its authoritative stored result. */
	async run(
		ctx: WorkflowContext,
		command: ActivityCommand,
		path: string,
		fingerprint: string,
	): Promise<ActivityAttemptResultType> {
		this.#assertOpen();
		const activity = command.activity;
		const item = Object.freeze(
			{
				activityId: activity.id,
				activityVersion: activity.version,
				input: durable.snapshot(
					await codec.write(activity.input, await codec.read(activity.input, command.input)),
					'activity item input',
				),
				origin: Object.freeze({
					workflowId: ctx.workflow.id,
					workflowVersion: ctx.version,
					runId: ctx.runId,
					instructionPath: path,
					instructionFingerprint: fingerprint,
				}),
				context: context.snapshot(ctx),
				...(command.options.location === undefined ? {} : {
					location: placement.SelectionSchema.parse(command.options.location),
				}),
				...(command.options.affinity === undefined ? {} : {
					affinity: freezeAffinity(command.options.affinity, 'activity item affinity'),
				}),
				placement: Object.freeze(activity.placement.choices.map((choice) =>
					Object.freeze({
						engine: choice.engine.id,
						mode: choice.mode,
					})
				)),
			} satisfies ActivityJobType,
		);
		const ref = await this.#dispatch.add(ctx, item, { key: `${ctx.runId}:${fingerprint}` });
		try {
			return await decode(await this.#dispatch.result(ctx, ref), activity);
		} catch (error) {
			if (!context.cancelled(error) && !ctx.signal.aborted) throw error;
			const reason = durable.value(
				faultCore.encode(ctx.signal.aborted ? ctx.signal.reason : error),
				'activity cancellation',
			);
			await this.#dispatch.cancel(this.#control, ref, reason);
			return Object.freeze({ type: 'cancelled', reason: durable.restore(reason) });
		}
	}

	/** Stop attached executors and release Scheduler-owned dispatch state. */
	close(reason?: unknown): Promise<void> {
		if (this.#closePromise !== undefined) return this.#closePromise;
		this.#closed = true;
		this.#reason = reason;
		this.#closePromise = (async () => {
			const errors: unknown[] = [];
			for (const executor of [...this.#executors]) {
				try {
					await executor[Symbol.asyncDispose]();
				} catch (error) {
					errors.push(error);
				}
			}
			this.#executors.clear();
			if (this.#disposeDispatch) {
				try {
					await this.#dispatch.close(reason);
				} catch (error) {
					errors.push(error);
				}
			}
			await this.#control[Symbol.asyncDispose]();
			if (errors.length > 0) throw new AggregateError(errors, 'Activity job shutdown failed.');
		})();
		return this.#closePromise;
	}

	[Symbol.asyncDispose](): Promise<void> {
		return this.close();
	}

	/** Reject new scheduler work with the original close reason once shutdown begins. */
	#assertOpen(): void {
		if (this.#closed) throw new SchedulerClosedError(this.#reason);
	}
}

/** Create the dispatch and admission facade used by `workflow.scheduler()`. */
export function createActivityJobs(options: SchedulerOptions, clock: context.Clock): ActivityJobs {
	const id = options.id ?? 'workflow-scheduler';
	assert.id(id, 'Scheduler');
	const owner = options.activityDispatch ?? dispatch.memory({ capacity: options.activityCapacity ?? 10_000, clock });
	return new ActivityJobs({
		id,
		clock,
		dispatch: owner,
		claimDuration: assert.duration(options.claimDuration ?? { seconds: 45 }, 'activity claim duration'),
		disposeDispatch: options.activityDispatch === undefined || options.disposeActivityDispatch === true,
	});
}

/** Decode one stored terminal item result through the replayed activity definition. */
async function decode(result: ActivityJobResultType, activity: ActivityReference): Promise<ActivityAttemptResultType> {
	if (result.type === 'failure') {
		return Object.freeze({ type: 'failure', failure: await failures.decode(result.failure, activity.failures) });
	}
	if (result.type === 'success') {
		return Object.freeze({ type: 'success', value: await codec.read(activity.result, durable.restore(result.value)) });
	}
	if (result.type === 'fault') return Object.freeze({ type: 'fault', fault: durable.restore(result.fault) });
	return Object.freeze({ type: 'cancelled', reason: durable.restore(result.reason) });
}
