/** The workflow interpreter: it drives a workflow program and runs retry, map, race and parallel instructions. @module */
import { perform } from './step.ts';
import * as codec from '@okikio/schema/codec';
import { TriggerEffect, TriggerSchema } from './trigger.ts';
import * as contextCore from '@okikio/context';
import * as effects from '@okikio/capability/effect';
import * as requirement from '@okikio/capability/requirement';
import * as result from '@okikio/result';
import * as recordCore from '@okikio/collection/record';
import { Reducer } from './reducer.ts';
import * as retryCore from './retry.ts';
import { MAX_ACTIVE_CHILDREN, Scope } from './scope.ts';
import { createActivityJobs, SchedulerClosedError } from './jobs.ts';
import type {
	Scheduler,
	SchedulerOptions,
	WorkflowCompletionAny,
	WorkflowContext,
	WorkflowControlInstruction,
	WorkflowDefinition,
	WorkflowInstruction,
	WorkflowMapInstruction,
	WorkflowOperation,
	WorkflowParallelInstruction,
	WorkflowRaceInstruction,
	WorkflowRetryInstruction,
	WorkflowRunOptions,
} from './types.ts';
import * as assert from './assert.ts';
import {
	CancelledError,
	CleanupFailureError,
	CleanupInstructionError,
	ContinueAsNewError,
	FaultError,
} from './errors.ts';
import { identify, operation, sleep } from './instructions.ts';
import { workflowContext } from './context.ts';
import {
	activityCompletion,
	cancellationReason,
	cancelled,
	decodeCompletion,
	encodeCompletion,
	exitFailure,
	failed,
	fault,
	isCancellation,
	isTerminalError,
	success,
} from './outcomes.ts';
import {
	assertUniqueKey,
	closeIterator,
	createBranch,
	failFast,
	instructionPath,
	isSiblingCancellation,
	ownedBounded,
	SiblingCancellation,
} from './siblings.ts';

/** Execute one workflow program through an instruction interpreter. */
export async function run<Workflow extends WorkflowDefinition>(
	options: WorkflowRunOptions<Workflow>,
): Promise<import('./types.ts').WorkflowResult<Workflow>> {
	recordCore.assert(options, 'workflow run options');
	const normalized = Object.freeze({ ...options } satisfies WorkflowRunOptions<Workflow>);
	if (normalized.implementation.definition !== normalized.ctx.workflow) {
		throw new TypeError('Workflow implementation and context must reference the same exact definition.');
	}
	const cleanups: WorkflowOperation<unknown, unknown>[] = [];
	let primaryFailure: unknown;
	let hasPrimaryFailure = false;
	let value: import('./types.ts').WorkflowResult<Workflow> | undefined;
	try {
		const unvalidated = await driveIterator(
			normalized.implementation.program(normalized.ctx),
			normalized.ctx,
			normalized.scheduler,
			`${normalized.ctx.workflow.id}@${normalized.ctx.version}`,
			cleanups,
		);
		value = await codec.read(
			normalized.ctx.workflow.result,
			await codec.write(normalized.ctx.workflow.result, unvalidated),
		) as import('./types.ts').WorkflowResult<
			Workflow
		>;
	} catch (error) {
		primaryFailure = error;
		hasPrimaryFailure = true;
	}

	const cleanupFailures = await runCleanups(cleanups, normalized.ctx, normalized.scheduler);
	if (hasPrimaryFailure) {
		if (cleanupFailures.length > 0) throw new CleanupFailureError(primaryFailure, cleanupFailures);
		throw primaryFailure;
	}
	if (cleanupFailures.length > 0) {
		throw new AggregateError(cleanupFailures, 'Workflow completed, but one or more required cleanups failed.');
	}
	return value!;
}

/**
 * A branch owns its deferred work until it returns or throws. Close it before the parent
 * selects a result or retries. A cleanup defect must stop retries even if the body succeeded.
 */
async function resolveOperation<Value, Failure>(
	childOperation: WorkflowOperation<Value, Failure>,
	ctx: WorkflowContext,
	scheduler: Scheduler,
	path = `${ctx.workflow.id}@${ctx.version}/operation`,
): Promise<Value> {
	assert.operation(childOperation);
	const cleanups: WorkflowOperation<unknown, unknown>[] = [];
	let value: Value;
	try {
		value = await driveIterator(childOperation[Symbol.iterator](), ctx, scheduler, path, cleanups);
	} catch (primary) {
		const failures = await runCleanups(cleanups, ctx, scheduler, path);
		if (failures.length > 0) throw new CleanupFailureError(primary, failures);
		throw primary;
	}
	const failures = await runCleanups(cleanups, ctx, scheduler, path);
	if (failures.length > 0) throw new FaultError(new AggregateError(failures, 'Branch cleanup failed.'));
	return value;
}

/**
 * Create the standard workflow Scheduler.
 *
 * The Scheduler interprets control instructions, admits activity items to the
 * configured dispatch owner, and delegates other leaf commands to the command
 * host. Independent executors claim matching activity work from dispatch.
 */
export function scheduler(input: SchedulerOptions = {}): Scheduler {
	recordCore.assert(input, 'workflow scheduler options');
	const options = Object.freeze({ ...input } satisfies SchedulerOptions);
	const jobs = createActivityJobs(options, options.clock ?? contextCore.SystemClock);
	let closed = false;
	let closePromise: Promise<void> | undefined;

	const scheduler = Object.freeze(
		{
			/**
			 * Interpret one requested instruction through its declared provider and optional history. Input
			 * admission precedes provider capacity allocation.
			 */
			async schedule(ctx: WorkflowContext, instruction: WorkflowInstruction, path: string) {
				if (closed) return fault(new SchedulerClosedError());
				const identity = await identify(instruction, path);
				const next = async (): Promise<WorkflowCompletionAny> => {
					if (instruction.category === 'control') return await runControl(ctx, instruction, path, scheduler);
					if (instruction.type === 'defer') return success(undefined);
					if (instruction.type === 'continue') throw new ContinueAsNewError(instruction.input);
					try {
						if (instruction.type === 'step') return success((await perform(instruction)).value);
						if (instruction.type === 'activity') {
							// Admission requirements run before provider placement. This prevents an
							// unauthorized request from consuming engine capacity. Target-bearing
							// permissions remain declarations only until activity code checks a target.
							const admission = requirement.scope(ctx, options.requirements);
							const active = requirement.attach(admission, instruction.activity.requirements);
							await requirement.check(active, instruction.activity.requirements);
							return activityCompletion(await jobs.run(ctx, instruction, path, identity.fingerprint));
						}
						if (instruction.type === 'effect') {
							if (instruction.effect !== TriggerEffect && !ctx.workflow.effects.includes(instruction.effect)) {
								return fault(
									new TypeError(
										`Workflow ${JSON.stringify(ctx.workflow.id)} emitted undeclared effect ${
											JSON.stringify(instruction.effect.id)
										}.`,
									),
								);
							}
							if (options.effect === undefined) return fault(new effects.MissingEffectEmitterError());
							let value = instruction.value;
							if (instruction.effect === TriggerEffect) {
								const request = TriggerSchema.parse(value);
								const target = [...ctx.workflow.activities, ...ctx.workflow.workflows].find((entry) =>
									entry.kind === request.definition.kind && entry.id === request.definition.id &&
									entry.version === request.definition.version
								);
								if (!target) throw new TypeError('Background work must be declared by the workflow.');
								value = {
									...request,
									input: await codec.write(target.input, await codec.read(target.input, request.input)),
								};
							}
							const occurrence = await effects.create(instruction.effect, value, {
								key: identity.fingerprint,
							});
							await options.effect.emit(ctx, occurrence);
							return success(undefined);
						}
						if (instruction.type === 'wait-event' && options.events !== undefined) {
							return success(await options.events.wait(ctx, instruction, path));
						}
						if (options.command === undefined) {
							return fault(
								new TypeError(`Workflow command ${JSON.stringify(instruction.type)} has no configured host.`),
							);
						}
						return await options.command(ctx, instruction, path);
					} catch (error) {
						return isCancellation(error) ? cancelled(cancellationReason(error)) : fault(error);
					}
				};
				if (options.history === undefined) return await next();
				return await options.history.schedule({
					ctx,
					instruction,
					path,
					identity,
					next,
					encode: (completion) => encodeCompletion(instruction, completion),
					decode: (completion) => decodeCompletion(ctx.workflow, instruction, completion),
				});
			},
			async register(options: import('./types.ts').EngineRegistrationOptions) {
				if (closed) throw new SchedulerClosedError();
				return await jobs.register(options);
			},
			close(reason?: unknown) {
				if (closePromise !== undefined) return closePromise;
				closed = true;
				closePromise = (async () => {
					await jobs.close(reason);
					if (options.disposeHistory === true && options.history !== undefined) await options.history.close(reason);
				})();
				return closePromise;
			},
			[Symbol.asyncDispose]: async (): Promise<void> => await scheduler.close(),
		} satisfies Scheduler,
	);
	return scheduler;
}

/**

 * Advance one generator with stable instruction paths; register successful defer requests and unwind

 * on any terminal error.

 */
async function driveIterator<Value>(
	iterator: Generator<WorkflowInstruction, Value, WorkflowCompletionAny>,
	ctx: WorkflowContext,
	scheduler: Scheduler,
	basePath: string,
	cleanups: WorkflowOperation<unknown, unknown>[],
): Promise<Value> {
	let resume: WorkflowCompletionAny | undefined;
	let index = 0;
	const explicitKeys = new Set<string>();
	try {
		while (true) {
			if (resume?.type === 'fault') throw new FaultError(resume.fault);
			if (resume?.type === 'cancelled') throw new CancelledError(resume.reason);
			await ctx.checkpoint();
			let step: IteratorResult<WorkflowInstruction, Value>;
			try {
				step = resume === undefined ? iterator.next() : iterator.next(resume);
			} catch (error) {
				if (resume?.type === 'failure' && error !== resume.failure) {
					throw new CleanupFailureError(resume.failure, [error]);
				}
				throw error;
			}
			if (step.done) return step.value;
			const instruction = step.value;
			assert.instruction(instruction);
			assertUniqueKey(explicitKeys, instruction);
			const path = instructionPath(basePath, index, instruction);
			index += 1;
			let completion: WorkflowCompletionAny;
			try {
				completion = await scheduler.schedule(ctx, instruction, path);
			} catch (error) {
				if (error instanceof ContinueAsNewError) throw error;
				throw new FaultError(error);
			}
			if (instruction.category === 'command' && instruction.type === 'defer' && completion.type === 'success') {
				cleanups.push(operation(instruction.cleanup));
			}
			resume = completion;
		}
	} catch (error) {
		const cleanup = closeIterator(iterator);
		if (!cleanup.success) throw new CleanupFailureError(error, [cleanup.failure]);
		throw error;
	}
}

/** Run registered cleanup in reverse order under a fresh, unpaused context; retain every cleanup failure. */
async function runCleanups(
	cleanups: readonly WorkflowOperation<unknown, unknown>[],
	ctx: WorkflowContext,
	scheduler: Scheduler,
	path = `${ctx.workflow.id}@${ctx.version}`,
): Promise<readonly unknown[]> {
	if (cleanups.length === 0) return Object.freeze([]);
	await using owned = contextCore.create({
		id: `${ctx.runId}:cleanup`,
		...(ctx.traceId === undefined ? {} : { traceId: ctx.traceId }),
		...(ctx.deploymentId === undefined ? {} : { deploymentId: ctx.deploymentId }),
		startedAt: ctx.startedAt,
		clock: ctx.clock,
	});
	const cleanupContext = workflowContext(ctx, owned, false);
	const failures: unknown[] = [];
	for (let index = cleanups.length - 1; index >= 0; index -= 1) {
		try {
			await resolveOperation(
				cleanups[index]!,
				cleanupContext,
				scheduler,
				`${path}/cleanup/${index}`,
			);
		} catch (error) {
			failures.push(error);
		}
	}
	return Object.freeze(failures);
}

/**

 * Select a control interpreter and preserve faults, cancellation and cleanup defects as terminal

 * completions.

 */
async function runControl(
	ctx: WorkflowContext,
	instruction: WorkflowControlInstruction,
	path: string,
	scheduler: Scheduler,
): Promise<WorkflowCompletionAny> {
	try {
		if (instruction.type === 'parallel') return await runParallel(ctx, instruction, path, scheduler);
		if (instruction.type === 'race') return await runRace(ctx, instruction, path, scheduler);
		if (instruction.type === 'map') return await runMap(ctx, instruction, path, scheduler);
		return await runRetry(ctx, instruction, path, scheduler);
	} catch (error) {
		if (error instanceof ContinueAsNewError) throw error;
		if (
			error instanceof CleanupFailureError || error instanceof CleanupInstructionError || error instanceof FaultError
		) {
			return fault(error instanceof FaultError ? error.fault : error);
		}
		if (isCancellation(error)) return cancelled(cancellationReason(error));
		return failed(error);
	}
}

/**

 * Run keyed branches with bounded ownership; settled mode captures business failures while terminal

 * defects still stop siblings.

 */
async function runParallel(
	ctx: WorkflowContext,
	instruction: WorkflowParallelInstruction,
	path: string,
	scheduler: Scheduler,
): Promise<WorkflowCompletionAny> {
	const entries = Object.entries(instruction.operations);
	const concurrency = Math.min(instruction.concurrency ?? entries.length, entries.length);
	if (instruction.failure === 'settle') {
		const values = await ownedBounded(entries, concurrency, ctx, async ([key, childOperation], branchCtx) => {
			try {
				return [
					key,
					result.ok(await resolveOperation(childOperation, branchCtx, scheduler, `${path}/${encodeURIComponent(key)}`)),
				] as const;
			} catch (error) {
				if (isTerminalError(error)) throw error;
				return [key, result.fail(error)] as const;
			}
		});
		return success(Object.freeze(Object.fromEntries(values)));
	}
	const values = await failFast(entries, concurrency, ctx, async ([key, childOperation], branchCtx) => {
		return [
			key,
			await resolveOperation(childOperation, branchCtx, scheduler, `${path}/${encodeURIComponent(key)}`),
		] as const;
	});
	return success(Object.freeze(Object.fromEntries(values)));
}

/** Observe the first branch exit, then cancel and join losers before exposing its value or failure. */
async function runRace(
	ctx: WorkflowContext,
	instruction: WorkflowRaceInstruction,
	path: string,
	scheduler: Scheduler,
): Promise<WorkflowCompletionAny> {
	const entries = Object.entries(instruction.operations).sort(([left], [right]) => left.localeCompare(right));
	if (entries.length > MAX_ACTIVE_CHILDREN) {
		throw new RangeError(`Workflow race cannot start more than ${MAX_ACTIVE_CHILDREN} child operations.`);
	}
	const reducer = new Reducer();
	const scope = new Scope();
	const branches = entries.map(([key, childOperation]) => {
		const branch = createBranch(reducer, ctx, `workflow race branch ${key}`, async (branchCtx) => {
			const value = await resolveOperation(childOperation, branchCtx, scheduler, `${path}/${encodeURIComponent(key)}`);
			return Object.freeze({ key, value });
		});
		scope.addChild(branch);
		return Object.freeze({ key, branch, result: branch.start() });
	});
	const first = await Promise.race(branches.map(async (entry) => Object.freeze({ entry, exit: await entry.result })));
	// Exit type, rather than the thrown value, decides whether a failure exists.
	const hasPrimary = first.exit.type !== 'success';
	const primary = exitFailure(first.exit);
	const reason = new SiblingCancellation(
		hasPrimary ? primary : `Workflow race was won by ${first.entry.key}.`,
	);
	await scope.close(reason);
	const settled = await Promise.all(branches.map(async (entry) => Object.freeze({ entry, exit: await entry.result })));
	const cleanupFailures = settled
		.filter(({ entry, exit }) => entry !== first.entry && exit.type !== 'success')
		.map(({ exit }) => exitFailure(exit))
		.filter((failure) => !isSiblingCancellation(failure));
	if (hasPrimary) {
		if (cleanupFailures.length > 0) throw new CleanupFailureError(primary, cleanupFailures);
		throw primary;
	}
	if (cleanupFailures.length > 0) throw new CleanupFailureError(first.exit, cleanupFailures);
	return success(first.exit.value);
}

/** Run keyed item operations with bounded branch ownership and retain input order in the returned values. */
async function runMap(
	ctx: WorkflowContext,
	instruction: WorkflowMapInstruction,
	path: string,
	scheduler: Scheduler,
): Promise<WorkflowCompletionAny> {
	if (instruction.failure === 'settle') {
		const values = await ownedBounded(instruction.entries, instruction.concurrency, ctx, async (entry, branchCtx) => {
			try {
				return result.ok(
					await resolveOperation(entry.operation, branchCtx, scheduler, `${path}/${encodeURIComponent(entry.key)}`),
				);
			} catch (error) {
				if (isTerminalError(error)) throw error;
				return result.fail(error);
			}
		});
		return success(Object.freeze(values));
	}
	const values = await failFast(instruction.entries, instruction.concurrency, ctx, async (entry, branchCtx) => {
		return await resolveOperation(entry.operation, branchCtx, scheduler, `${path}/${encodeURIComponent(entry.key)}`);
	});
	return success(Object.freeze(values));
}

/**

 * Repeat only business failures under a distinct attempt path; faults and cancellation bypass logical

 * retry.

 */
async function runRetry(
	ctx: WorkflowContext,
	instruction: WorkflowRetryInstruction,
	path: string,
	scheduler: Scheduler,
): Promise<WorkflowCompletionAny> {
	let previous: unknown;
	for (let attempt = 1; attempt <= instruction.maximumAttempts; attempt += 1) {
		try {
			return success(await resolveOperation(instruction.operation, ctx, scheduler, `${path}/attempt:${attempt}`));
		} catch (error) {
			if (isTerminalError(error)) throw error;
			previous = error;
			if (attempt < instruction.maximumAttempts && instruction.delay !== undefined) {
				const delay = retryCore.delay(instruction, path, attempt);
				await resolveOperation(sleep(delay.toString()), ctx, scheduler, `${path}/retry-delay:${attempt}`);
			}
		}
	}
	return failed(previous);
}
