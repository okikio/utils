/** Types for the commands a workflow gives and for the ways a workflow completes. @module */
import type { Reader } from '@okikio/schema';
import type { SelectionType } from '../placement.ts';
import type { CatalogEntryIdentity } from '@okikio/collection/catalog';
import type { EffectDefinition } from '@okikio/capability/effect';
import {
	type ActivityReference,
	type EngineAffinityType,
	type WorkflowAnnotations,
	type WorkflowReference,
	type WorkflowSchema,
} from './definition.ts';

/** Shared instruction metadata. */
export interface WorkflowInstructionBase {
	/** Instruction category used to route this workflow instruction base without inspecting its payload. */
	readonly category: 'command' | 'control';
	/** Stable discriminant for this workflow instruction base variant. */
	readonly type: string;
	/** Contract version used to distinguish incompatible workflow instruction base shapes. */
	readonly version: number;
	/** Caller-stable key used for deterministic identity or keyed coordination. */
	readonly key?: string;
	/** Serializable operator-facing annotations that do not affect execution semantics. */
	readonly annotations?: WorkflowAnnotations;
}

/** Shared leaf-command metadata. */
export interface WorkflowCommandBase extends WorkflowInstructionBase {
	/** Instruction category used to route this workflow command base without inspecting its payload. */
	readonly category: 'command';
}

/** Shared control-instruction metadata. */
export interface WorkflowControlBase extends WorkflowInstructionBase {
	/** Instruction category used to route this workflow control base without inspecting its payload. */
	readonly category: 'control';
}

/** Public options accepted by simple workflow commands. */
export interface WorkflowCommandOptions {
	/** Caller-stable key used for deterministic identity or keyed coordination. */
	readonly key?: string;
	/** Serializable operator-facing annotations that do not affect execution semantics. */
	readonly annotations?: WorkflowAnnotations;
}

/** Wait for one event addressed to this run and key. The deadline must remain the same on replay. */
export type EventWaitType<Value = unknown> = WorkflowCommandOptions & {
	readonly event: WorkflowSignal<Value>;
	readonly key: string;
	readonly until?: string;
	readonly duration?: never;
};

/** Start a timer once. A durable host keeps its original deadline after a restart. */
export type DurationWaitType = WorkflowCommandOptions & {
	readonly duration: Temporal.DurationLike | string;
	readonly event?: never;
	readonly until?: never;
};

/** Wait until an absolute UTC instant. */
export type UntilWaitType = WorkflowCommandOptions & {
	readonly until: string;
	readonly event?: never;
	readonly duration?: never;
};

/** Public options accepted by activity requests. */
export interface ActivityCommandOptions extends WorkflowCommandOptions {
	/** Intersected required compute boundaries, retained in instruction identity and claims. */
	readonly location?: SelectionType;
	/** Exact host-affinity fields that a live registration must match. */
	readonly affinity?: EngineAffinityType;
	/**
	 * Scope segments below the run's scope, such as `op/42`, so a fair store shares workers among the run's operations.
	 * It can never replace the run's scope, and the whole path must stay within the scope rules. Not part of the
	 * instruction digest, so changing it does not block replay.
	 */
	readonly scope?: string;
	/** Units held while the activity runs, such as `{ slot: 1, tab: 1 }`. Default `{ slot: 1 }`. Not part of the digest. */
	readonly demand?: Readonly<Record<string, number>>;
	/** At most 4 shared limit keys, such as `host:example.com`. Not part of the digest. */
	readonly constraints?: readonly string[];
}

/** Activity execution command. */
export interface ActivityCommand<Value = unknown, Failure = unknown> extends WorkflowCommandBase {
	/** Stable discriminant for this activity variant. */
	readonly type: 'activity';
	/** Activity declaration or reference whose validated attempt is requested. */
	readonly activity: ActivityReference;
	/** Activity input retained as serializable workflow instruction data. */
	readonly input: unknown;
	/** Caller-selected policy for this operation. */
	readonly options: ActivityCommandOptions;
	/** Compile-time result inference slot; it is not a live result promise. */
	readonly _value?: Value;
	/** Compile-time failure inference slot; consumers do not use it as runtime outcome authority. */
	readonly _failure?: Failure;
}

/** Durable sleep command. */
export interface WorkflowSleepCommand extends WorkflowCommandBase {
	/** Stable discriminant for this workflow sleep variant. */
	readonly type: 'sleep';
	/** Lease or wait duration applied by this workflow sleep. */
	readonly duration: Temporal.Duration;
}

/** Absolute timer persisted by a durable host; no local execution slot is held while waiting. */
export interface WorkflowTimerCommand extends WorkflowCommandBase {
	/** Timer instruction discriminant. */
	readonly type: 'sleep-until';
	/** Canonical UTC instant. */
	readonly until: string;
}

/** Stable signal definition. */
export interface WorkflowSignal<Value = unknown> extends CatalogEntryIdentity {
	/** Stable discriminant for this workflow signal value. */
	readonly kind: 'workflow-signal';
	/** Human-readable workflow signal purpose used by documentation and diagnostics. */
	readonly description?: string;
	/** Schema that validates each value delivered for this workflow signal. */
	readonly value: WorkflowSchema<unknown, Value>;
}

/** Result of a named event wait. A received undefined value is distinct from timeout. */
export type EventResult<Value> = Readonly<{ type: 'received'; value: Value }> | Readonly<{ type: 'timeout' }>;

/** One saved wait. Use a different eventKey for each logical wait in a run. */
export interface WorkflowEventCommand<Value = unknown> extends WorkflowCommandBase {
	/** Marks a saved wait for a named event during replay. */
	readonly type: 'wait-event';
	/** The event of this workflow event command. */
	readonly event: WorkflowSignal<Value>;
	/** The event key of this workflow event command. */
	readonly eventKey: string;
	/** Absolute UTC deadline. Replay must request the same deadline. */
	readonly until?: string;
}

/** Wait for one matching signal value. */
export interface WorkflowWaitCommand<Value = unknown> extends WorkflowCommandBase {
	/** Stable discriminant for this workflow wait variant. */
	readonly type: 'wait';
	/** Event declaration understood by a custom command host. */
	readonly signal: WorkflowSignal<Value>;
	/** Optional correlation or matching data supplied to the signal host. */
	readonly input: unknown;
}

/** Public options accepted by child workflow operations. */
export interface ChildOptions extends WorkflowCommandOptions {
	/** Intersected required compute boundaries, retained in instruction identity and claims. */
	readonly location?: SelectionType;
	/** Policy that relates child-work cancellation to the parent lifetime. */
	readonly cancellation?: 'follow-parent' | 'request' | 'independent';
	/** Whether the parent waits for the child result or deliberately discards it. */
	readonly result?: 'wait' | 'discard';
}

/** Start or await one child workflow. */
export interface ChildWorkflowCommand<Value = unknown, Failure = unknown> extends WorkflowCommandBase {
	/** Stable discriminant for this childworkflow variant. */
	readonly type: 'child-workflow';
	/** Declared child-workflow reference whose input and result contracts are known. */
	readonly workflow: WorkflowReference;
	/** Child-workflow input retained as serializable instruction data. */
	readonly input: unknown;
	/** Caller-selected policy for this operation. */
	readonly options: ChildOptions;
	/** Compile-time result inference slot; it is not a live result promise. */
	readonly _value?: Value;
	/** Compile-time failure inference slot; consumers do not use it as runtime outcome authority. */
	readonly _failure?: Failure;
}

/** Emit one declared effect through the Scheduler's authoritative effect owner. */
export interface WorkflowEffectCommand extends WorkflowCommandBase {
	/** Stable discriminant for this workflow effect variant. */
	readonly type: 'effect';
	/** Exact declared effect definition emitted by this workflow instruction. */
	readonly effect: EffectDefinition;
	/** Effect value validated by the exact effect definition before authoritative acceptance. */
	readonly value: unknown;
}

/** Register one cleanup operation for the current workflow scope. */
export interface WorkflowDeferCommand extends WorkflowCommandBase {
	/** Stable discriminant for this workflow defer variant. */
	readonly type: 'defer';
	/** Cleanup activity or child workflow registered for workflow-scope cleanup. */
	readonly cleanup: ActivityCommand<unknown, unknown> | ChildWorkflowCommand<unknown, unknown>;
}

/** End the current run and atomically continue with new input. */
export interface WorkflowContinueCommand extends WorkflowCommandBase {
	/** Stable discriminant for this workflow continue variant. */
	readonly type: 'continue';
	/** New workflow input persisted for the continued run generation. */
	readonly input: unknown;
}

/** Public options accepted by parallel coordination. */
export interface WorkflowParallelOptions extends WorkflowCommandOptions {
	/** Maximum child operations allowed to make progress at once. */
	readonly concurrency?: number;
	/** Sibling-failure policy for this parallel operation. */
	readonly failure?: 'fail-fast' | 'settle';
}

/** Versioned, repeatable work executed by the workflow worker. */
export interface LocalStep<Input, Value> {
	/** Stable name of the operation. */
	readonly id: string;
	/** Change when a saved answer would have a different meaning. */
	readonly version: string;
	/** Validate the JSON input before invoking run. */
	readonly input: Reader<Input>;
	/** Validate the JSON answer before commit and on recovery. */
	readonly result: Reader<Value>;
	/** Bound the duration of this call. Losing a claim can cause a repeat before commit. */
	run(input: Input): Value | PromiseLike<Value>;
}

/** Local code stays on the worker. Only the identity, input digest and answer are durable. */
export interface StepCommand extends WorkflowCommandBase {
	/** Select the local path without activity dispatch. */
	readonly type: 'step';
	/** Worker-owned implementation for this version. */
	readonly step: LocalStep<unknown, unknown>;
	/** Immutable JSON input included in the fingerprint. */
	readonly input: unknown;
}

/** Leaf instructions requesting one interpreter-owned action. */
export type WorkflowCommand =
	| StepCommand
	| ActivityCommand
	| WorkflowSleepCommand
	| WorkflowTimerCommand
	| WorkflowWaitCommand
	| WorkflowEventCommand
	| ChildWorkflowCommand
	| WorkflowEffectCommand
	| WorkflowDeferCommand
	| WorkflowContinueCommand;

/** Successful instruction completion. */
export interface WorkflowSuccess<Value = unknown> {
	/** Stable discriminant for this workflow success variant. */
	readonly type: 'success';
	/** Validated success value returned to the suspended workflow generator. */
	readonly value: Value;
}

/** Declared instruction failure completion. */
export interface WorkflowFailure<Failure = unknown> {
	/** Stable discriminant for this workflow failure variant. */
	readonly type: 'failure';
	/** Expected declared failure returned to the suspended workflow generator. */
	readonly failure: Failure;
}

/** Unexpected interpreter or implementation fault completion. */
export interface WorkflowFault {
	/** Stable discriminant for this workflow fault variant. */
	readonly type: 'fault';
	/** Unexpected fault data that must not be treated as a declared failure. */
	readonly fault: unknown;
}

/** Cancelled instruction completion. */
export interface WorkflowCancelled {
	/** Stable discriminant for this workflow cancelled variant. */
	readonly type: 'cancelled';
	/** Cancellation reason propagated from the owning workflow or Task lifetime. */
	readonly reason: unknown;
}

/** WorkflowCompletion returned by an interpreter for one suspended instruction. */
export type WorkflowCompletion<Value = unknown, Failure = unknown> =
	| WorkflowSuccess<Value>
	| WorkflowFailure<Failure>
	| WorkflowFault
	| WorkflowCancelled;

/** Runtime-erased completion. */
export type WorkflowCompletionAny = WorkflowCompletion<unknown, unknown>;
