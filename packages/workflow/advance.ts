/**
 * Advance one claimed run: replay its history, apply the next instruction, and record the completion.
 *
 * @module
 */
import { perform, readAnswer } from './step.ts';
import * as placement from './placement.ts';
import * as codec from '@okikio/schema/codec';
import { TriggerEffect, TriggerSchema } from './trigger.ts';
import * as telemetry from '@okikio/telemetry/instrument';
import * as context from '@okikio/context';
import * as failures from '@okikio/result/failure';
import { elapsed } from '@okikio/duration';
import { temporal } from '@okikio/duration/temporal';
import { AsyncDisposableStack } from '@okikio/dispose';
import type { Cursor, LiveRuns } from './replay/live.ts';
import { Steps } from './replay/steps.ts';
import { replay } from './replay/rebuild.ts';
import { address, decode, encode, ExecutionError, fingerprint, identity } from './execution.ts';
import type { ActivationType, ExecutionStore, IntentType, OutcomeType } from './execution.ts';
import { context as workflowContext } from './context.ts';
import { identify } from './instructions.ts';
import type { WorkflowCompletionAny, WorkflowImplementation, WorkflowInstruction } from './types.ts';
import { failure } from './attempt.ts';
/** A failed connection can hide a successful commit. Keep the cause for the host
 * and bypass workflow failure handling until a fresh snapshot resolves the gap. */
class UnconfirmedStep extends ExecutionError {
	constructor(cause: unknown) {
		super('step_commit_unknown');
		this.cause = cause;
	}
}

/** A renewal can fail while application code is awaiting I/O. Storage failures
 * must leave recovery to a fresh claimant, even if the callback has returned. */
function checkRenewal(error: unknown): void {
	if (error instanceof ExecutionError) throw error;
	if (error !== undefined) throw new UnconfirmedStep(error);
}

/**
 * Rebuild one workflow from saved step results, then stop at its first unfinished step.
 * Local steps may repeat reads before commit. Put external writes in activities. The generator must request the same steps during replay.
 * A saved wait releases this local advance without calling generator return/catch/finally.
 */
async function advanceWork(
	activation: ActivationType,
	workflows: ReadonlyMap<string, WorkflowImplementation>,
	capabilities: ReadonlySet<string>,
	policies: ReadonlySet<string>,
	store: ExecutionStore,
	instrument: telemetry.Instrument,
	observation: telemetry.Observation,
	live?: LiveRuns,
): Promise<void> {
	const policy = await fingerprint(activation.policy);
	if (!policies.has(policy)) {
		await store.block(activation, 'policy_binding');
		return;
	}
	const implementation = workflows.get(address(activation.ref.definition));
	if (implementation === undefined) {
		await store.block(activation, 'missing_version');
		return;
	}
	const rules = activation.policy.workflows.find((entry) =>
		address(entry.definition) === address(activation.ref.definition)
	);
	if (rules === undefined || rules.requires.some((entry) => !capabilities.has(entry))) {
		await store.block(activation, 'capability_binding');
		return;
	}
	// Only this activation can produce this sentinel, after its continuation has durably committed.
	const continued = new Error('The root workflow segment continued.');
	let count = 0;
	let renewal: Promise<void> | undefined;
	let lost: unknown;
	// Keep permission while rebuilding this turn, including slow storage calls.
	// Coalesce renewals so a delayed database cannot create overlapping renew requests.
	const timer = setInterval(() => {
		if (renewal !== undefined) return;
		renewal = store.renew(activation.claim).catch((error: unknown) => {
			lost = error;
		}).finally(() => {
			renewal = undefined;
		});
	}, activation.policy.claims.renewEveryMs);
	try {
		// A saved prefix costs one guarded read. The generator and input codecs run
		// outside the lock. Stores without a snapshot retain their single-step contract.
		const rows = store.publish ? await store.readSteps?.(activation) : undefined;
		const savedRun = rows ? await live?.take(activation, implementation, policy, rows) : undefined;
		await using lifetime = savedRun?.lifetime ?? new AsyncDisposableStack();
		let cursor = savedRun?.cursor;
		if (!cursor) {
			const parent = lifetime.use(context.create({ id: activation.ref.id, instrument }));
			const ctx = lifetime.use(
				await workflowContext({
					definition: implementation.definition,
					input: decode(activation.input),
					runId: activation.ref.id,
					ctx: parent,
				}),
			);
			const program = implementation.program(ctx);
			const iterator = (activation.location === undefined ? program : placement.scope(activation.location, program))
				[Symbol.iterator]();
			cursor = { iterator, keys: new Set(), roots: new Map() };
		}
		// Include the suspended root in this turn. Repeating it must still check
		// its identity and consume its newly committed answer exactly once.
		count = savedRun ? savedRun.cursor.roots.size - 1 : 0;
		const steps = rows && new Steps(rows, count, savedRun?.cursor.batch);
		const enabled = rows !== undefined && live !== undefined;
		const retained: Cursor | undefined = enabled ? cursor : undefined;
		const result = await replay(cursor.iterator, {
			/**
			 * Save or reuse this instruction under the current activation claim. A missing completion leaves a
			 * saved wait for a later worker turn.
			 */
			async step(command, path, parent) {
				checkRenewal(lost);
				if (parent === undefined && ++count > rules.maxInstructions) throw new ExecutionError('instruction_limit');
				if (command.type === 'continue') {
					if (parent !== undefined) {
						throw new ExecutionError(
							'continuation_scope',
							'Continue only from the root sequence after joining branches.',
						);
					}
					if (store.continue === undefined) throw new ExecutionError('continuation_binding');
					await store.continue(activation, {
						path,
						fingerprint: (await identify(command, path)).fingerprint,
						input: encode(
							await codec.write(
								implementation.definition.input,
								await codec.read(implementation.definition.input, command.input),
							),
							activation.policy.limits.inputBytes,
						),
					}, count);
					throw continued;
				}
				const intent = {
					...await plan(command, path, activation, implementation),
					...(parent === undefined ? {} : { parent }),
				};
				if (retained && parent === undefined) retained.roots.set(path, intent.fingerprint);
				const saved = steps?.visit(intent);
				if (saved) return saved.outcome === null ? undefined : await completion(command, saved.outcome);
				if (command.type === 'step') {
					// Never run application code until the claimed snapshot has ruled out a
					// prior answer. The store checks the claim again when committing the result.
					if (!steps || !store.capabilities.includes('workflow.steps') || !rules.requires.includes('workflow.steps')) {
						throw new ExecutionError('step_binding');
					}
					const answer = await localAnswer(command, activation.policy.limits.resultBytes);
					checkRenewal(lost);
					let committed: OutcomeType | undefined;
					try {
						committed = await store.instruction(activation, { ...intent, answer }, { park: false });
					} catch (error) {
						if (error instanceof ExecutionError) throw error;
						throw new UnconfirmedStep(error);
					}
					if (!committed) throw new ExecutionError('step_commit');
					return await completion(command, committed);
				}
				if (steps && (intent.type === 'activity' || (intent.type === 'child-workflow' && !intent.discard))) {
					steps.stage(intent);
					return;
				}
				const outcome = await store.instruction(activation, intent, { park: false });
				return outcome === undefined ? undefined : await completion(command, outcome);
			},
			skip(parent) {
				steps?.skip(parent);
			},
			async close(parent) {
				if (steps && !steps.hasCleanup(parent)) return true;
				return store.cleanupScope === undefined || await store.cleanupScope(activation, parent);
			},
			async verify(parent, instructions) {
				if (steps) steps.verify(parent, instructions);
				else await store.verify!(activation, parent, instructions);
			},
			async choose(path, key) {
				if (!store.choose) throw new ExecutionError('unsupported_instruction');
				return await store.choose(activation, path, key);
			},
		}, retained);
		if (!result.done) {
			if (steps && store.publish) {
				await store.publish(activation, result.pending, steps.requests(result.pending));
				if (retained && live && lost === undefined) {
					await live.park(activation, implementation, policy, retained, lifetime);
				}
				return;
			}
			if (!store.park) throw new ExecutionError('unsupported_instruction');
			await store.park(activation, result.pending);
			return;
		}
		const value = await codec.write(implementation.definition.result, result.value);
		await store.finish(
			activation,
			{ type: 'success', value: encode(value, activation.policy.limits.resultBytes) },
			count,
		);
	} catch (error) {
		if (error === continued) return;
		if (error instanceof UnconfirmedStep) throw error.cause;
		observation.fail(error);
		if (error instanceof ExecutionError && error.code === 'stale_claim') return;
		if (error instanceof ExecutionError) {
			await store.block(activation, error.code);
			return;
		}
		await store.finish(activation, await failure(error), count);
	} finally {
		clearInterval(timer);
		await renewal;
	}
}
/** Faults need the same durable position as successes. Catch only application
 * and schema errors here. A rejected commit cannot be reported as a saved fault. */
async function localAnswer(
	command: Extract<WorkflowInstruction, { type: 'step' }>,
	maximum: number,
): Promise<NonNullable<IntentType['answer']>> {
	let value: unknown;
	try {
		value = (await perform(command)).raw;
	} catch (error) {
		return {
			type: 'fault',
			code: 'step_fault',
			message: error instanceof Error ? error.message.slice(0, 2048) : 'Local step failed.',
		};
	}
	return { type: 'success', value: encode(value, maximum) };
}

/** Revalidate a stored result before returning control to the generator. */
async function completion(command: WorkflowInstruction, outcome: OutcomeType): Promise<WorkflowCompletionAny> {
	if (outcome.type === 'fault') return { type: 'fault', fault: outcome };
	if (outcome.type === 'cancelled') return { type: 'cancelled', reason: outcome.reason };
	if (outcome.type === 'failure') {
		if (command.type !== 'activity' && command.type !== 'child-workflow') throw new ExecutionError('failure_binding');
		const definitions = command.type === 'activity' ? command.activity.failures : command.workflow.failures;
		const definition = definitions.find((entry) => entry.id === outcome.id);
		if (!definition) throw new ExecutionError('failure_binding');
		return {
			type: 'failure',
			failure: await failures.create(definition, { data: outcome.data, message: outcome.message }),
		};
	}
	let value = decode(outcome.value);
	if (command.type === 'step') value = readAnswer(command, value);
	if (command.type === 'activity') value = await codec.read(command.activity.result, value);
	if (command.type === 'child-workflow' && command.options.result !== 'discard') {
		value = await codec.read(command.workflow.result, value);
	}
	if (command.type === 'sleep') value = temporal.Instant.from(value as string);
	if (command.type === 'wait-event') {
		const event = value as { type: 'received'; value: unknown } | { type: 'timeout' };
		if (event.type === 'received') {
			value = { type: 'received', value: await codec.read(command.event.value, event.value) };
		}
	}
	return { type: 'success', value };
}
/** Check that the program declared this step. Its implementation can live in another worker. */
async function plan(
	command: WorkflowInstruction,
	path: string,
	run: ActivationType,
	owner: WorkflowImplementation,
): Promise<IntentType> {
	const base = { path, fingerprint: (await identify(command, path)).fingerprint };
	if (command.type === 'step') {
		return { ...base, type: 'step', input: encode(command.input, run.policy.limits.inputBytes) };
	}
	if (command.category === 'control') {
		return {
			...base,
			type: 'control',
			...(command.type === 'race' ? { branches: Object.keys(command.operations) } : {}),
		};
	}
	if (command.type === 'defer') {
		if (
			!run.policy.workflows.find((entry) => address(entry.definition) === address(run.ref.definition))?.requires
				.includes('workflow.cleanup')
		) {
			throw new ExecutionError('cleanup_policy', 'Declare workflow.cleanup to reserve durable cleanup capacity.');
		}
		return { ...base, type: 'defer', cleanup: await plan(command.cleanup, `${path}/cleanup`, run, owner) };
	}
	if (command.type === 'activity') {
		if (!owner.definition.activities.includes(command.activity)) throw new ExecutionError('activity_binding');
		return {
			...base,
			type: 'activity',
			...(command.options.location === undefined ? {} : { location: command.options.location }),
			...(command.options.affinity === undefined ? {} : { affinity: command.options.affinity }),
			...(command.options.scope === undefined ? {} : { scope: command.options.scope }),
			...(command.options.demand === undefined ? {} : { demand: command.options.demand }),
			...(command.options.constraints === undefined ? {} : { constraints: command.options.constraints }),
			definition: identity(command.activity),
			input: encode(
				await codec.write(command.activity.input, await codec.read(command.activity.input, command.input)),
				run.policy.limits.inputBytes,
			),
		};
	}
	if (command.type === 'child-workflow') {
		if (!owner.definition.workflows.includes(command.workflow)) throw new ExecutionError('workflow_binding');
		return {
			...base,
			type: 'child-workflow',
			...(command.options.location === undefined ? {} : { location: command.options.location }),
			definition: identity(command.workflow),
			input: encode(
				await codec.write(command.workflow.input, await codec.read(command.workflow.input, command.input)),
				run.policy.limits.inputBytes,
			),
			discard: command.options.result === 'discard',
			cancellation: command.options.cancellation ?? 'follow-parent',
		};
	}
	if (command.type === 'effect' && command.effect === TriggerEffect) {
		const request = TriggerSchema.parse(command.value);
		const declarations = request.definition.kind === 'activity'
			? owner.definition.activities
			: owner.definition.workflows;
		const definition = declarations.find((entry) => address(identity(entry)) === address(request.definition));
		if (!definition) throw new ExecutionError('trigger_binding');
		return {
			...base,
			type: 'child-workflow',
			definition: request.definition,
			input: encode(
				await codec.write(definition.input, await codec.read(definition.input, request.input)),
				run.policy.limits.inputBytes,
			),
			discard: true,
			cancellation: 'independent',
		};
	}
	if (command.type === 'wait-event') {
		return {
			...base,
			type: 'wait-event',
			event: command.event.id,
			eventKey: command.eventKey,
			...(command.until === undefined ? {} : { due: command.until }),
		};
	}
	if (command.type === 'sleep') {
		const delay = elapsed(command.duration);
		if (!Number.isFinite(delay) || delay < 0) throw new ExecutionError('timer_duration');
		return { ...base, type: 'sleep', delay };
	}
	if (command.type === 'sleep-until') return { ...base, type: 'sleep-until', due: command.until };
	throw new ExecutionError('unsupported_instruction', `Durable PostgreSQL execution does not support ${command.type}.`);
}
/** Correlate one short replay advance. Dormant waits end this span and release worker capacity. */
export async function advance(
	activation: ActivationType,
	workflows: ReadonlyMap<string, WorkflowImplementation>,
	capabilities: ReadonlySet<string>,
	policies: ReadonlySet<string>,
	store: ExecutionStore,
	instrument: telemetry.Instrument,
	live?: LiveRuns,
): Promise<void> {
	await instrument.span(
		'workflow.advance',
		{ run_id: activation.ref.id, definition: activation.ref.definition.id },
		(observation) => advanceWork(activation, workflows, capabilities, policies, store, instrument, observation, live),
		activation.trace,
	);
}
