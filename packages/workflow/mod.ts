/**
 * Run a named sequence while recording completed instructions so another attempt can continue. Restarting
 * an ordinary function from its first line can otherwise repeat both expensive work and external writes.
 *
 * A workflow definition describes the sequence. Activities perform the individual operations. Placement
 * chooses eligible executors, and claims prevent replaced attempts from committing new guarded work.
 *
 * Replay uses recorded instruction outcomes, not saved stack frames or live sockets. In-memory stores
 * survive replacement only within their owning process. Use durable storage for process recovery, and
 * receiver idempotency or transactional receipts for external writes.
 *
 * @example
 * ```ts
 * import * as activity from '@okikio/activity';
 * import * as engine from '@okikio/activity/engine';
 * import * as context from '@okikio/context';
 * import * as dispatch from '@okikio/workflow/dispatch';
 * import * as history from '@okikio/workflow/history';
 * import * as workflow from '@okikio/workflow';
 *
 * import * as schema from '@okikio/schema';
 * const TextSchema = schema.string();
 *
 * const Local = engine.define({ id: 'local' });
 * const Echo = activity.define({
 * 	id: 'example.echo',
 * 	version: '1',
 * 	input: TextSchema,
 * 	result: TextSchema,
 * 	placement: engine.require(Local),
 * });
 *
 * const EchoWorkflow = workflow.define({
 * 	id: 'example.echo-workflow',
 * 	version: '1',
 * 	input: TextSchema,
 * 	result: TextSchema,
 * 	activities: [Echo],
 * });
 * const EchoLive = workflow.handler(EchoWorkflow, function* (ctx) {
 * 	return yield* activity.request(Echo, ctx.input);
 * });
 *
 * await using parent = context.create({ id: 'example-parent' });
 * await using jobs = dispatch.memory();
 * await using records = history.memory();
 * await using scheduler = workflow.scheduler({
 * 	activityDispatch: jobs,
 * 	history: records,
 * });
 * await using executor = await workflow.executor({
 * 	dispatch: jobs,
 * 	engine: Local,
 * 	hostId: 'example-host',
 * 	capacity: 1,
 * 	provider: {
 * 		activities: [Echo],
 * 		async run(_ctx, attempt) {
 * 			return Object.freeze({ type: 'success', value: attempt.input });
 * 		},
 * 	},
 * });
 * await using run = await workflow.context({
 * 	definition: EchoWorkflow,
 * 	runId: 'example-run',
 * 	input: 'hello',
 * 	ctx: parent,
 * });
 *
 * console.log(
 * 	await workflow.run({
 * 		ctx: run,
 * 		implementation: EchoLive,
 * 		scheduler,
 * 	}),
 * ); // hello
 * ```
 *
 * @module
 */

import * as codec from '@okikio/schema/codec';
import * as catalogCore from '@okikio/collection/catalog';
import type { DefinitionInput as CatalogDefinitionInput } from '@okikio/collection/catalog';
import * as effects from '@okikio/capability/effect';
import * as requirement from '@okikio/capability/requirement';
import * as recordCore from '@okikio/collection/record';
import * as schema from '@okikio/schema';
import type {
	WorkflowCatalog,
	WorkflowDefinition,
	WorkflowDocument,
	WorkflowImplementation,
	WorkflowOptions,
	WorkflowSelection,
} from './types.ts';
import * as assert from './assert.ts';
import { continueRun } from './instructions.ts';
export { run, scheduler } from './interpreter.ts';
export { cancelled, failed, fault, signal, success } from './outcomes.ts';

export { TriggerEffect } from './trigger.ts';
export type { Trigger, TriggerOptions } from './trigger.ts';

/** Define one immutable workflow contract. */
export function define<const Authoring extends WorkflowOptions>(input: Authoring): WorkflowDefinition<Authoring> {
	recordCore.assert(input, 'workflow definition');
	assert.identifier(input.id, 'workflow');
	assert.identifier(input.version, 'workflow version');
	schema.assert(codec.input(input.input), 'workflow input schema');
	schema.assert(codec.input(input.result), 'workflow result schema');
	const failures = input.failures === undefined ? Object.freeze([]) : catalogCore.compose(input.failures);
	const workflowEffects = input.effects === undefined ? Object.freeze([]) : effects.compose(input.effects);
	const activities = input.activities === undefined ? Object.freeze([]) : catalogCore.compose(input.activities);
	const workflows = input.workflows === undefined ? Object.freeze([]) : catalogCore.compose(input.workflows);
	const requirements = input.requirements === undefined ? Object.freeze([]) : requirement.compose(input.requirements);
	return Object.freeze({
		kind: 'workflow',
		id: input.id,
		version: input.version,
		...(input.description === undefined ? {} : { description: input.description }),
		input: input.input,
		result: input.result,
		failures,
		effects: workflowEffects,
		activities,
		workflows,
		requirements,
	}) as WorkflowDefinition<Authoring>;
}

/** Bind a deterministic generator to one workflow definition. Use workflow.handler in the worker.
 * Yield activity requests for I/O so replay can reuse recorded answers. Binding starts no work.
 * The existing implement export accepts the same arguments. */
export function implement<Workflow extends WorkflowDefinition>(
	definition: Workflow,
	program: WorkflowImplementation<Workflow>['program'],
): WorkflowImplementation<Workflow> {
	if (typeof program !== 'function') throw new TypeError('Workflow implementation must provide a generator program.');
	return Object.freeze({ definition, program });
}

export { implement as handler };

/** Create a named immutable workflow catalog. */
export function catalog<
	const Namespace extends string,
	const Entries extends Readonly<Record<PropertyKey, WorkflowDefinition>>,
>(namespace: Namespace, entries: Entries): WorkflowCatalog<Entries> {
	return catalogCore.create(namespace, entries);
}

/** Select a key-preserving workflow catalog subset. */
export function select<
	const Entries extends Readonly<Record<PropertyKey, WorkflowDefinition>>,
	const Keys extends readonly (keyof Entries & string)[],
>(
	source: WorkflowCatalog<Entries>,
	keys: Keys,
): WorkflowSelection<Entries[Keys[number]], Pick<Entries, Keys[number]>> {
	return catalogCore.select(source, keys);
}

/** Compose workflows, catalogs, selections, and nested arrays. */
export function compose<Entry extends WorkflowDefinition>(
	...input: readonly CatalogDefinitionInput<Entry>[]
): readonly Entry[] {
	return catalogCore.compose(...input);
}

/** Create deterministic JSON-safe workflow documentation. */
export function document(input: CatalogDefinitionInput<WorkflowDefinition>): readonly WorkflowDocument[] {
	return Object.freeze(
		catalogCore.values(input).map((definition) =>
			Object.freeze({
				id: definition.id,
				version: definition.version,
				...(definition.description === undefined ? {} : { description: definition.description }),
				inputVendor: codec.input(definition.input)['~standard'].vendor,
				resultVendor: codec.input(definition.result)['~standard'].vendor,
				failures: Object.freeze(definition.failures.map((entry) => entry.id)),
				effects: Object.freeze(definition.effects.map((entry) => entry.id)),
				activities: Object.freeze(definition.activities.map((entry) => entry.id)),
				workflows: Object.freeze(definition.workflows.map((entry) => entry.id)),
				requirements: requirement.document(definition.requirements),
			})
		),
	);
}

export { continueRun as continue };
export { SchedulerClosedError } from './jobs.ts';
export type {
	ActivityAddOptions,
	ActivityAttemptControl,
	ActivityAttemptResultType,
	ActivityAttemptType,
	ActivityClaimOptions,
	ActivityClaimType,
	ActivityCommand,
	ActivityCommandOptions,
	ActivityDispatch,
	ActivityDispatchStatsType,
	ActivityItemReference,
	ActivityJobResultType,
	ActivityJobType,
	ActivityOriginType,
	ActivityReference,
	ActivityRetryOptions,
	ChildOptions,
	ChildWorkflowCommand,
	ComputeType,
	EngineAffinityType,
	EngineCapacityType,
	EngineChoiceModeType,
	EngineChoiceReference,
	EnginePlacementReference,
	EnginePlacementType,
	EngineProvider,
	EngineReference,
	EngineRegistration,
	EngineRegistrationOptions,
	ExecutorActivityType,
	ExecutorJoinOptions,
	ExecutorLeaseType,
	ExecutorOptions,
	History,
	HistoryCompletionType,
	HistoryEntryType,
	HistoryFailureOccurrenceType,
	HistoryFailureType,
	HistoryInput,
	HistoryOptions,
	HistorySnapshotType,
	HistoryValueType,
	LocalStep,
	MemoryDispatchOptions,
	MemoryHistory,
	Scheduler,
	SchedulerOptions,
	StepCommand,
	WorkflowAnnotations,
	WorkflowCancelled,
	WorkflowCatalog,
	WorkflowCommand,
	WorkflowCommandBase,
	WorkflowCommandHandler,
	WorkflowCommandOptions,
	WorkflowCompletion,
	WorkflowCompletionAny,
	WorkflowContext,
	WorkflowContextOptions,
	WorkflowContinueCommand,
	WorkflowControlBase,
	WorkflowControlInstruction,
	WorkflowDeferCommand,
	WorkflowDefinition,
	WorkflowDocument,
	WorkflowDurableValue,
	WorkflowEffectCommand,
	WorkflowFailure,
	WorkflowFailures,
	WorkflowFault,
	WorkflowImplementation,
	WorkflowInput,
	WorkflowInstruction,
	WorkflowInstructionBase,
	WorkflowInstructionDescription,
	WorkflowInstructionIdentity,
	WorkflowMapEntry,
	WorkflowMapInstruction,
	WorkflowMapOptions,
	WorkflowOperation,
	WorkflowOperationFailure,
	WorkflowOperationFailures,
	WorkflowOperations,
	WorkflowOperationValue,
	WorkflowOperationValues,
	WorkflowOptions,
	WorkflowParallelInstruction,
	WorkflowParallelOptions,
	WorkflowProgram,
	WorkflowRaceInstruction,
	WorkflowRaceOptions,
	WorkflowRaceResult,
	WorkflowReference,
	WorkflowResult,
	WorkflowRetryInstruction,
	WorkflowRetryOptions,
	WorkflowRunOptions,
	WorkflowSchema,
	WorkflowSelection,
	WorkflowSettledValues,
	WorkflowSignal,
	WorkflowSleepCommand,
	WorkflowSuccess,
	WorkflowTimerCommand,
	WorkflowWaitCommand,
} from './types.ts';

export { executor } from './jobs.ts';

export { client, ExitError } from './client.ts';
export type { Admission, Client, ClientOptions, ClientStore, SubmitType } from './client.ts';
export { serve } from './serve.ts';
export type { ServeInput, ServeOptions, Serving } from './serve.ts';
export type { EngineBinding } from './engines.ts';
export {
	ControlOptionsSchema,
	ControlSchema,
	ExecutionError,
	FinalizationSchema,
	PolicySchema,
	ReferenceSchema,
	SnapshotSchema,
} from './execution.ts';
export type { ControlOptionsType, ControlType } from './execution.ts';
export { ContinuationSchema } from './execution.ts';
export type { ContinuationType } from './execution.ts';
export type {
	ActivationType,
	AdmissionType,
	AttemptType,
	Claim,
	DefinitionType,
	ExecutionStore,
	HostType,
	IdentityType,
	InputType,
	IntentType,
	InvocationType,
	JobType,
	LocalActivity,
	OutcomeType,
	PolicyType,
	ReferenceType,
	SavedStep,
	SnapshotType,
	ValueType,
} from './execution.ts';

export type { DurationWaitType, EventResult, EventWaitType, UntilWaitType, WorkflowEventCommand } from './types.ts';

export type { ProgressType } from './execution.ts';

export { step } from './step.ts';
export { events } from './events.ts';
export type { EventInbox } from './events.ts';

export {
	activity,
	child,
	defer,
	describe,
	effect,
	identify,
	map,
	operation,
	parallel,
	race,
	retry,
	sleep,
	sleepUntil,
	wait,
	waitForEvent,
} from './instructions.ts';
export {
	CancelledError,
	CleanupFailureError,
	CleanupInstructionError,
	ContinueAsNewError,
	FaultError,
} from './errors.ts';
export { context } from './context.ts';

/** Required compute scopes and incarnation references; imports do not register hosts. */
export * as placement from './placement.ts';
/** Scope paths, priority bands, demand and shared limit keys of fair scheduling; nothing here starts work. */
export * as partition from './partition.ts';
