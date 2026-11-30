/** Types for workflow instructions: retry, map, race and parallel control, and the program a workflow runs. @module */
import type { Result as ExplicitResult } from '@okikio/result';
import {
	type WorkflowAnnotations,
	type WorkflowContext,
	type WorkflowDefinition,
	type WorkflowDurableValue,
	type WorkflowResult,
} from './definition.ts';
import {
	type ActivityCommand,
	type WorkflowCommand,
	type WorkflowCommandOptions,
	type WorkflowCompletionAny,
	type WorkflowControlBase,
} from './commands.ts';

/** Keyed parallel child-operation coordination. */
export interface WorkflowParallelInstruction<Operations_ extends WorkflowOperations = WorkflowOperations>
	extends WorkflowControlBase {
	/** Stable discriminant for this workflow parallel variant. */
	readonly type: 'parallel';
	/** Keyed child operations coordinated by this workflow parallel. */
	readonly operations: Operations_;
	/** Maximum child operations allowed to make progress at once. */
	readonly concurrency?: number;
	/** Normalized sibling-failure policy persisted with the control instruction. */
	readonly failure: 'fail-fast' | 'settle';
}

/** Public options accepted by race coordination. */
export type WorkflowRaceOptions = WorkflowCommandOptions;

/** First-terminal child-operation coordination. */
export interface WorkflowRaceInstruction<Operations_ extends WorkflowOperations = WorkflowOperations>
	extends WorkflowControlBase {
	/** Stable discriminant for this workflow race variant. */
	readonly type: 'race';
	/** Keyed child operations coordinated by this workflow race. */
	readonly operations: Operations_;
}

/** One keyed operation created for a mapped input. */
export interface WorkflowMapEntry<Value = unknown, Failure = unknown> {
	/** Caller-stable key used for deterministic identity or keyed coordination. */
	readonly key: string;
	/** Child operation coordinated by this workflow map. */
	readonly operation: WorkflowOperation<Value, Failure>;
}

/** Public options accepted by bounded mapping. */
export interface WorkflowMapOptions<Item> {
	/** Maximum child operations allowed to make progress at once. */
	readonly concurrency: number;
	/** Caller-stable key used for deterministic identity or keyed coordination. */
	readonly key: (item: Item, index: number) => string;
	/** Sibling-failure policy for mapped child operations. */
	readonly failure?: 'fail-fast' | 'settle';
	/** Optional stable key attached to the generated map control instruction. */
	readonly instructionKey?: string;
	/** Serializable operator-facing annotations that do not affect execution semantics. */
	readonly annotations?: WorkflowAnnotations;
}

/** Bounded keyed mapping coordination. */
export interface WorkflowMapInstruction<Value = unknown, Failure = unknown> extends WorkflowControlBase {
	/** Stable discriminant for this workflow map variant. */
	readonly type: 'map';
	/** Ordered entries retained by this workflow map. */
	readonly entries: readonly WorkflowMapEntry<Value, Failure>[];
	/** Maximum child operations allowed to make progress at once. */
	readonly concurrency: number;
	/** Normalized sibling-failure policy persisted with the map instruction. */
	readonly failure: 'fail-fast' | 'settle';
}

/** Public options accepted by workflow-level retry. */
export interface WorkflowRetryOptions extends WorkflowCommandOptions {
	/** Maximum logical attempts permitted before the workflow retry becomes terminal. */
	readonly maximumAttempts: number;
	/** Initial retry delay before another workflow retry attempt is eligible. */
	readonly delay?: Temporal.DurationLike | string;
	/** Multiplier applied to successive retry delays. */
	readonly backoff?: number;
	/** Upper bound for calculated retry delay. */
	readonly maximumDelay?: Temporal.DurationLike | string;
	/** Bounded randomization factor applied to retry delay. */
	readonly jitter?: number;
}

/** Repeat one operation according to one explicit policy. */
export interface WorkflowRetryInstruction<Value = unknown, Failure = unknown> extends WorkflowControlBase {
	/** Stable discriminant for this workflow retry variant. */
	readonly type: 'retry';
	/** Child operation coordinated by this workflow retry. */
	readonly operation: WorkflowOperation<Value, Failure>;
	/** Maximum logical attempts permitted before the workflow retry becomes terminal. */
	readonly maximumAttempts: number;
	/** Initial retry delay before another workflow retry attempt is eligible. */
	readonly delay?: Temporal.Duration;
	/** Multiplier applied to successive retry delays. */
	readonly backoff: number;
	/** Upper bound for calculated retry delay. */
	readonly maximumDelay?: Temporal.Duration;
	/** Bounded randomization factor applied to retry delay. */
	readonly jitter: number;
}

/** Serializable description of one yielded workflow instruction. */
export interface WorkflowInstructionDescription {
	/** Deterministic or canonical path associated with this workflow instruction description. */
	readonly path: string;
	/** Instruction category used to route this workflow instruction description without inspecting its payload. */
	readonly category: WorkflowInstruction['category'];
	/** Stable discriminant for this workflow instruction description variant. */
	readonly type: WorkflowInstruction['type'];
	/** Contract version used to distinguish incompatible workflow instruction description shapes. */
	readonly version: number;
	/** Caller-stable key used for deterministic identity or keyed coordination. */
	readonly key?: string;
	/** Serializable operator-facing annotations that do not affect execution semantics. */
	readonly annotations?: WorkflowAnnotations;
	/** JSON-safe instruction payload used in deterministic fingerprint calculation. */
	readonly payload: WorkflowDurableValue;
}

/** Stable persisted identity material for one yielded workflow instruction. */
export interface WorkflowInstructionIdentity {
	/** Human-readable workflow instruction identity purpose used by documentation and diagnostics. */
	readonly description: WorkflowInstructionDescription;
	/** Stable fingerprint recorded to detect semantic divergence on replay. */
	readonly fingerprint: string;
}

/** Instructions coordinating nested operations. */
export type WorkflowControlInstruction =
	| WorkflowParallelInstruction
	| WorkflowRaceInstruction
	| WorkflowMapInstruction
	| WorkflowRetryInstruction;

/** Any instruction understood by a workflow interpreter. */
export type WorkflowInstruction = WorkflowCommand | WorkflowControlInstruction;

/** Author-facing yieldable workflow value. */
export interface WorkflowOperation<Value, Failure = never> {
	/** Compile-time success type marker. It carries no runtime workflow state. */
	readonly _value?: Value;
	/** Compile-time declared-failure marker. It carries no runtime workflow state. */
	readonly _failure?: Failure;
	/** Yield this operation's serializable instruction and return its validated successful completion. */
	[Symbol.iterator](): Generator<WorkflowInstruction, Value, WorkflowCompletionAny>;
}

/** Extract the success value from an operation. */
export type WorkflowOperationValue<Value extends WorkflowOperation<unknown, unknown>> = Value extends
	WorkflowOperation<infer Output, infer _Failure> ? Output : never;

/** Extract the failure value from an operation. */
export type WorkflowOperationFailure<Value extends WorkflowOperation<unknown, unknown>> = Value extends
	WorkflowOperation<infer _Output, infer Failure> ? Failure : never;

/** Keyed operation record. */
export type WorkflowOperations = Readonly<Record<string, WorkflowOperation<unknown, unknown>>>;

/** Key-preserving operation success values. */
export type WorkflowOperationValues<Values extends WorkflowOperations> = {
	readonly [Key in keyof Values]: WorkflowOperationValue<Values[Key]>;
};

/** Key-preserving settled operation values. */
export type WorkflowSettledValues<Values extends WorkflowOperations> = {
	readonly [Key in keyof Values]: ExplicitResult<
		WorkflowOperationValue<Values[Key]>,
		WorkflowOperationFailure<Values[Key]>
	>;
};

/** Union of failures represented by a keyed operation record. */
export type WorkflowOperationFailures<Values extends WorkflowOperations> = WorkflowOperationFailure<
	Values[keyof Values]
>;

/** WorkflowResult returned by a race. */
export type WorkflowRaceResult<Values extends WorkflowOperations> = {
	readonly [Key in keyof Values]: Readonly<{ readonly key: Key; readonly value: WorkflowOperationValue<Values[Key]> }>;
}[keyof Values];

/** Workflow generator program. */
export type WorkflowProgram<Value> = Generator<WorkflowInstruction, Value, WorkflowCompletionAny>;

/** Exact workflow implementation. */
export interface WorkflowImplementation<Workflow extends WorkflowDefinition = WorkflowDefinition> {
	/** Exact import-safe definition bound to this workflow implementation. */
	readonly definition: Workflow;
	/** Deterministic generator program bound to the exact workflow definition. */
	program(ctx: WorkflowContext<Workflow>): WorkflowProgram<WorkflowResult<Workflow>>;
}

/** Leaf-command execution supplied for non-activity workflow commands. */
export type WorkflowCommandHandler = (
	ctx: WorkflowContext,
	command: Exclude<WorkflowCommand, ActivityCommand>,
	path: string,
) => Promise<WorkflowCompletionAny>;
