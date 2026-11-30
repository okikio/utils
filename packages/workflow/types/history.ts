/** Types for the saved history that lets a workflow replay. @module */
import { type WorkflowContext, type WorkflowDurableValue } from './definition.ts';
import { type WorkflowCompletionAny } from './commands.ts';
import { type WorkflowInstruction, type WorkflowInstructionIdentity } from './instructions.ts';

/** JSON-safe representation of a value retained in workflow completion history. */
export type HistoryValueType =
	| Readonly<{ readonly kind: 'undefined' }>
	| Readonly<{ readonly kind: 'value'; readonly value: WorkflowDurableValue }>;

/** JSON-safe expected-failure occurrence retained by workflow history. */
export interface HistoryFailureOccurrenceType {
	/** Stable failure definition ID resolved through the replayed workflow contract. */
	readonly id: string;
	/** JSON-safe failure data revalidated before the occurrence is reconstructed. */
	readonly data: WorkflowDurableValue;
	/** Durable failure message retained without a process-local cause. */
	readonly message: string;
}

/** JSON-safe expected-failure representation retained by workflow history. */
export type HistoryFailureType =
	| Readonly<{ readonly kind: 'occurrence'; readonly value: HistoryFailureOccurrenceType }>
	| Readonly<{ readonly kind: 'value'; readonly value: HistoryValueType }>;

/** JSON-safe completion record that a durable workflow history can persist directly. */
export type HistoryCompletionType =
	| Readonly<{ readonly type: 'success'; readonly value: HistoryValueType }>
	| Readonly<{ readonly type: 'failure'; readonly failure: HistoryFailureType }>
	| Readonly<{ readonly type: 'fault'; readonly fault: HistoryValueType }>
	| Readonly<{ readonly type: 'cancelled'; readonly reason: HistoryValueType }>;

/** Input passed to one workflow instruction history owner. */
export interface HistoryInput {
	/** Workflow execution context containing the stable run identity. */
	readonly ctx: WorkflowContext;
	/** Exact instruction yielded at the current deterministic path. */
	readonly instruction: WorkflowInstruction;
	/** Deterministic path within the workflow program. */
	readonly path: string;
	/** Stable description and fingerprint used to verify replay. */
	readonly identity: WorkflowInstructionIdentity;
	/** Advances this instruction when history has no recorded completion. */
	readonly next: () => Promise<WorkflowCompletionAny>;
	/** Encodes a newly produced completion into the JSON-safe history representation. */
	readonly encode: (completion: WorkflowCompletionAny) => Promise<HistoryCompletionType>;
	/** Decodes one stored history completion through the current exact workflow definitions. */
	readonly decode: (completion: HistoryCompletionType) => Promise<WorkflowCompletionAny>;
}

/**
 * Authoritative instruction-history behavior used by a Scheduler.
 *
 * A history can return a recorded completion during replay or call `next()` to
 * advance a new instruction. Durable implementations must persist identity
 * before external dispatch and fence concurrent owners in their own storage
 * transaction/claim model.
 */
export interface History extends AsyncDisposable {
	/** Return a recorded completion or advance one new deterministic instruction. */
	schedule(input: HistoryInput): Promise<WorkflowCompletionAny>;
	/** Stop accepting new history work and release implementation-owned state. */
	close(reason?: unknown): Promise<void>;
}

/** Process-local history behavior with deterministic diagnostic inspection. */
export interface MemoryHistory extends History {
	/** Return the retained instruction state for one workflow run. */
	inspect(runId: string): HistorySnapshotType;
}

/** Bounded process-local history options used by `history.memory()`. */
export interface HistoryOptions {
	/** Maximum instruction records retained across all in-memory runs. */
	readonly maximumEntries?: number;
}

/** Immutable diagnostic record for one retained workflow instruction. */
export interface HistoryEntryType {
	/** Deterministic workflow instruction path. */
	readonly path: string;
	/** Fingerprint recorded when the instruction first entered history. */
	readonly fingerprint: string;
	/** JSON-safe recorded completion when the instruction reached terminal state. */
	readonly completion?: HistoryCompletionType;
	/** Whether one process-local caller currently owns the unresolved instruction. */
	readonly pending: boolean;
}

/** Immutable diagnostic snapshot of one workflow run's process-local history. */
export interface HistorySnapshotType {
	/** Stable workflow run identity. */
	readonly runId: string;
	/** Retained instruction records sorted by deterministic path. */
	readonly entries: readonly HistoryEntryType[];
}
