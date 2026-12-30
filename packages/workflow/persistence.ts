import type { ComputeType, EngineAffinityType, WorkflowDurableValue } from './types.ts';
import type { SelectionType } from './placement.ts';
import type { EffectDefinition, EffectEmitter, EffectEncoded } from '@okikio/capability/effect';
import type { TraceType } from '@okikio/telemetry/instrument';
import type { Context } from '@okikio/context';
import type { ResourceCollection, ResourceDefinition } from '@okikio/capability/resource';
import * as schema from '@okikio/schema';
import { object, text } from './validation.ts';
import type { ActivityReference } from './types.ts';
import {
	type ControlOptionsType,
	type ControlType,
	type OutcomeType,
	type ReferenceType,
	type SnapshotType,
	ValueSchema,
} from './execution.ts';
import { type AttemptType, type PolicyType } from './policies.ts';
import { type IdentityType } from './identity.ts';

/** Temporary permission for one attempt. The store creates it and rejects copied, expired, or replaced permission. */
export interface Claim {
	/** ID of the accepted run. Restarting a workflow advance or repairing the run keeps this ID. */
	readonly runId: string;
	/** ID of the saved job. A short workflow advance uses its run ID instead. */
	readonly jobId: string;
	/** Replacement number checked before a write or result is accepted. Older numbers cannot finish newer work. */
	readonly generation: number;
	/** Recovery revision. Manual repair increases it while preserving job IDs and external request keys. */
	readonly epoch: number;
	/** Attempt number starting at one. A try whose worker died still counts. */
	readonly sequence: number;
	/** Application-supplied ID of this worker registration. Simultaneous workers need distinct IDs. */
	readonly hostId: string;
	/** Worker replacement number. A process with the previous registration cannot publish a result. */
	readonly hostGeneration: number;
}
/** One short advance of a saved workflow. Its program rebuilds local variables from recorded step results. */
export interface ActivationType {
	/** Required saved compute boundaries inherited by nested work. */
	readonly location?: SelectionType;
	/** Optional diagnostic identity from admission. Old work can omit it. */
	readonly trace?: TraceType;
	/** Temporary permission supplied by the store for this attempt. Business authorization still belongs to the application. */
	readonly claim: Claim;
	/** Address of this saved run and its exact definition version. */
	readonly ref: ReferenceType;
	/** Checked input saved as data. Connections, functions, and resource collections do not belong here. */
	readonly input: schema.Output<typeof ValueSchema>;
	/** Copy of the accepted rules. A later deployment cannot silently change this run's retry limits. */
	readonly policy: PolicyType;
}
/** An activity job taken by a currently registered worker, with its saved input and attempt rules. */
export interface JobType extends ActivationType {
	/** Saved operation path. Stores that omit this cannot supply remote attempt provenance. */
	readonly path?: string;
	/** Fingerprint of the saved instruction, or admission for a standalone activity. */
	readonly fingerprint?: string;
	/** Pinned definition kind, ID and version used for exact binding. */
	readonly definition: IdentityType;
	/** Saved attempt limits and crash response for this activity. */
	readonly attempt: AttemptType;
}
/** Worker registration. A replacement changes its generation so the previous worker cannot publish. */
export interface HostType {
	/** Stable host identity supplied by its application. */
	readonly id: string;
	/** Replacement number checked before a write or result is accepted. Older numbers cannot finish newer work. */
	readonly generation: number;
}
/** Saved request for a workflow step. Its digest detects changed work at the same program position. */
export interface IntentType {
	/** Required finite scalar host facts, distinct from compute ancestry. */
	readonly affinity?: EngineAffinityType;
	/** Scope segments added below the run's scope for this activity, such as `op/42`. Not part of the digest. */
	readonly scope?: string;
	/** Units the activity holds while it runs, per dimension. Not part of the digest. */
	readonly demand?: Readonly<Record<string, number>>;
	/** Shared limit keys of the activity, at most 4. Not part of the digest. */
	readonly constraints?: readonly string[];
	/** Required saved compute boundaries inherited by nested work. */
	readonly location?: SelectionType;
	/** Step position rebuilt on replay, including the key supplied by the program. */
	readonly path: string;
	/** Digest of the requested work. A changed digest at the same position blocks replay. */
	readonly fingerprint: string;
	/** Pinned definition kind, ID and version used for exact binding. */
	readonly definition?: IdentityType;
	/** Checked input saved as data. Connections, functions, and resource collections do not belong here. */
	readonly input?: schema.Output<typeof ValueSchema>;
	/** Absolute UTC due instant for a durable timer. */
	readonly due?: string;
	/** Relative delay measured once by the storage clock, then saved as an absolute deadline. */
	readonly delay?: number;
	/** Save the child run without waiting for its result. The child still has its own completion obligation. */
	readonly discard?: boolean;
	/** Choose whether parent cancellation follows the child. An independent child keeps running. */
	readonly cancellation?: 'follow-parent' | 'request' | 'independent';
	/** Validated local answer carried to the store only on the first commit. */
	readonly answer?: Extract<OutcomeType, { type: 'success' | 'fault' }>;
	/** The local step stores an answer directly without creating a job. */
	readonly type: 'step' | 'activity' | 'child-workflow' | 'sleep' | 'sleep-until' | 'wait-event' | 'control' | 'defer';
	/** Saved cleanup request, registered before the generator continues. */
	readonly cleanup?: IntentType;
	/** Declared event ID for a saved wait instruction. */
	readonly event?: string;
	/** Address within the event ID; two waits can use the same event with different keys. */
	readonly eventKey?: string;
	/** Containing branch path. Root steps have no parent. */
	readonly parent?: string;
	/** Declared branch keys. Used to validate a saved race winner. */
	readonly branches?: readonly string[];
}
/** Data for a checked root instruction that requests a segment with fresh replay history. */
export const ContinuationSchema: schema.Reader<{
	path: string;
	fingerprint: string;
	input: {
		kind: 'undefined';
		value?: undefined;
	} | {
		kind: 'value';
		value: WorkflowDurableValue;
	};
}, unknown> = schema.define((input) => {
	const data = object(input, ['path', 'fingerprint', 'input']);
	return {
		/** Root instruction position. Nested branches cannot roll over the entire execution. */
		path: text(data.path, 1, 1024),
		/** Instruction identity checked before publishing the successor. */
		fingerprint: text(data.fingerprint, 1, 128),
		/** Same-definition input, validated and encoded by the worker before storage. */
		input: ValueSchema.parse(data.input),
	};
});
/** Persisted continuation instruction; it does not carry a successful business result. */
export type ContinuationType = schema.Output<typeof ContinuationSchema>;
/** Admission joins the caller transaction only through the store's explicit concrete bridge. */
export interface AdmissionType {
	/** Required saved compute boundaries inherited by nested work. */
	readonly location?: SelectionType;
	/** Optional diagnostic identity. It is excluded from command matching and authorization. */
	readonly trace?: TraceType;
	/** Pinned definition kind, ID and version used for exact binding. */
	readonly definition: IdentityType;
	/** Checked input saved as data. Connections, functions, and resource collections do not belong here. */
	readonly input: schema.Output<typeof ValueSchema>;
	/** Copy of the accepted rules. A later deployment cannot silently change this run's retry limits. */
	readonly policy: PolicyType;
	/** Application-authorized partition path, such as `acme/sales`, included in dedupe and lookups. */
	readonly scope: string;
	/** Stable scoped command or write key; changed content under the key conflicts. */
	readonly key: string;
	/** Requested priority band, 1 to 5. Omit to inherit the parent's band, or 3 for a root. Not part of dedupe. */
	readonly priority?: 1 | 2 | 3 | 4 | 5;
	/** Units the first job holds while it runs, per dimension. Not part of dedupe. */
	readonly demand?: Readonly<Record<string, number>>;
	/** Shared limit keys of the first job, at most 4. Not part of dedupe. */
	readonly constraints?: readonly string[];
	/** Temporary permission supplied by the store for this attempt. Business authorization still belongs to the application. */
	readonly claim?: Claim;
}
/** A single immutable step identity and its answer at the start of one activation. */
export interface SavedStep {
	/** Stable instruction path including the ordinal and the optional key. */
	readonly path: string;
	/** Enclosing branch path, or null at the root of the workflow. */
	readonly parent: string | null;
	/** Digest of the recorded request. A mismatch stops replay before publication. */
	readonly fingerprint: string;
	/** Recorded operation kind, such as activity or child-workflow. */
	readonly type: string;
	/** Recorded answer, or null if the operation has no answer in this snapshot. */
	readonly outcome: OutcomeType | null;
}
/** Storage operations used by clients and workers. Each state change must commit as one consistent operation. */
export interface ExecutionStore extends AsyncDisposable {
	/** Namespace isolation boundary included in every storage lookup. */
	readonly namespace: string;
	/** Storage guarantees checked when accepting work and starting a worker. */
	readonly capabilities: readonly string[];
	/** Subscribe before scanning. Notifications are hints; recovery must also work without them. */
	subscribe?(notify: () => void): Promise<() => Promise<void>>;
	/**
	 * Ask a result waiter to read one physical run again, including when the listener connects or reconnects.
	 * Return a function that detaches this waiter. Polling covers missed notices and unavailable listeners.
	 */
	onResult?(ref: ReferenceType, notify: () => void): () => void;
	/** Milliseconds until queued work or a saved deadline needs attention, measured by the database clock. Supply definitions with available worker capacity. */
	next?(options?: {
		readonly policyHashes?: readonly string[];
		readonly workflows?: readonly IdentityType[];
		readonly activities: readonly IdentityType[];
		readonly finalizers: readonly IdentityType[];
	}): Promise<number | undefined>;
	/** Save progress only while this exact attempt still owns the job. */
	report?(claim: Claim, effect: EffectEncoded, sequence: number): Promise<void>;
	/** Save one event for a run, including delivery before the wait is installed. */
	send?(ref: ReferenceType, event: string, key: string, value: schema.Output<typeof ValueSchema>): Promise<void>;
	/** Save the command and first job together, returning an existing matching command when appropriate. */
	accept(input: AdmissionType, tx?: unknown): Promise<ReferenceType>;
	/** Read saved state. Result waiters may skip progress except on failure, cancellation or a blocked run. */
	get(
		ref: ReferenceType,
		options?: { readonly children?: boolean; readonly resultOnly?: boolean },
	): Promise<SnapshotType>;
	/** Stop new ordinary claims for this run. Active claims, cleanup, cancellation, and saved event delivery can settle. */
	pause?(ref: ReferenceType, options: ControlOptionsType): Promise<ControlType>;
	/** Permit new claims after a revision-checked operator decision. This does not repair blocked work. */
	resume?(ref: ReferenceType, options: ControlOptionsType): Promise<ControlType>;
	/** Request cancellation of unfinished work. Return too_late if the run already has an intended exit. */
	cancel(ref: ReferenceType, reason: string): Promise<'requested' | 'too_late'>;
	/** Record the operator and reason, invalidate prior attempt permission, and grant a bounded number of extra tries. */
	repair(
		ref: ReferenceType,
		options: { readonly actor: string; readonly reason: string; readonly epoch: number; readonly attempts: number },
	): Promise<void>;
	/** Check the schema and database connection. A client can accept work while all workers are offline. */
	check(signal?: AbortSignal): Promise<void>;
	/** Register this worker's code versions, engine, and capacity without creating application resources. */
	register(
		id: string,
		definitions: readonly IdentityType[],
		engine: string,
		capacity: { readonly activations: number; readonly activities: number },
		leaseMs: number,
		registration?: {
			readonly compute?: ComputeType;
			readonly affinity?: EngineAffinityType;
			/** Match the full policy saved at admission. Omit for unrestricted hosts. An empty list accepts no work. */
			readonly policyHashes?: readonly string[];
		},
	): Promise<HostType>;
	/** Extend a still-live matching registration; an expired generation cannot be revived. */
	renewHost(host: HostType, leaseMs: number): Promise<void>;
	/** Mark this matching registration as drained after its local work has settled. */
	leave(host: HostType): Promise<void>;
	/** Take permission to advance one matching workflow without exceeding worker capacity. */
	activate(host: HostType, definitions: readonly IdentityType[]): Promise<ActivationType | undefined>;
	/** Take one eligible queued activity and save its started attempt in the same transaction. */
	take(host: HostType, definitions: readonly IdentityType[], finalizer?: boolean): Promise<JobType | undefined>;
	/**
	 * Take up to `limit` (1 to 64) eligible queued activities in one transaction, never more than the free slots of
	 * the host and its compute ancestors. A store without it is served one `take()` at a time. With
	 * `wait: false`, a shared compute node whose free capacity other claims hold now rejects with
	 * `ExecutionError('capacity_busy')` instead of queueing behind them. In this mode PostgreSQL also
	 * skips locked jobs, so the batch can be empty while another transaction holds matching jobs.
	 */
	takeBatch?(
		host: HostType,
		definitions: readonly IdentityType[],
		options: { readonly limit: number; readonly finalizer?: boolean; readonly wait?: boolean },
	): Promise<readonly JobType[]>;
	/** Renew current attempt permission up to its fixed deadline. Renewal does not mean the business work advanced. */
	renew(claim: Claim): Promise<void>;
	/** Read this claim's bounded history once. A missing answer may arrive before park. */
	readSteps?(activation: ActivationType): Promise<readonly SavedStep[]>;
	/** Recheck ownership, publish new waiting jobs together and park without losing concurrent completions. */
	publish?(activation: ActivationType, pending: readonly string[], requests: readonly IntentType[]): Promise<void>;
	/** Compare replay identity or atomically admit one job/child/timer and its waiting condition. */
	instruction(
		activation: ActivationType,
		intent: IntentType,
		options?: { readonly park: boolean },
	): Promise<OutcomeType | undefined>;
	/** Release this replay slot after saving every currently runnable branch. Recheck completions under the run lock. */
	park?(activation: ActivationType, pending: readonly string[]): Promise<void>;
	/** Close one branch's saved cleanup scope. False means cleanup work is still pending. */
	cleanupScope?(activation: ActivationType, parent: string): Promise<boolean>;
	/** Reject a completed branch whose recorded instruction count changed during replay. */
	verify?(activation: ActivationType, parent: string, instructions: number): Promise<void>;
	/** Save the first observed race winner and revoke losing queued attempts in the same transaction. */
	choose?(activation: ActivationType, path: string, key: string): Promise<string>;
	/** Propose an immutable exit after verifying the complete recorded instruction count. */
	finish(activation: ActivationType, outcome: OutcomeType, instructions: number): Promise<void>;
	/** Persist a bounded root-chain rollover. Registered durable cleanup must finish before the next segment is visible. */
	continue?(activation: ActivationType, intent: ContinuationType, instructions: number): Promise<void>;
	/** Block a workflow advance that cannot safely continue. Keep its saved evidence available for inspection. */
	block(activation: ActivationType, reason: string): Promise<void>;
	/** Accept the current attempt's result and save the next action: continue, retry later, or block for inspection. */
	complete(job: JobType, outcome: OutcomeType, disposition: 'transient' | 'permanent' | 'unknown'): Promise<void>;
	/** Find interrupted attempts and due waits in bounded groups. Recovery must work without notifications. */
	recover(limit: number): Promise<void>;
}
/** Local provider invocation. The activity package owns validation, requirements, resource access, and joined cleanup. */
export interface InvocationType {
	/** Exact saved job constraints, including physical pool host; pass through provider bridges without dropping them. */
	readonly location?: SelectionType;
	/** Real saved workflow and operation identity for remote diagnostics. */
	readonly origin?: import('./types.ts').ActivityOriginType;
	/** Borrowed cancellation and cleanup parent for this single invocation. */
	readonly ctx: Context;
	/** Explicit local engine; placement never infers a subprocess or remote transport. */
	readonly engine: { readonly kind: 'activity-engine'; readonly id: string };
	/** Borrowed resource collection; the application joins the host before closing it. */
	readonly resources: ResourceCollection;
	/** Checked input saved as data. Connections, functions, and resource collections do not belong here. */
	readonly input: unknown;
	/** ID of the saved job. A short workflow advance uses its run ID instead. */
	readonly jobId: string;
	/** Number of this invocation, starting at one. Previous crashed invocations still count. */
	readonly attempt: number;
	/** Temporary permission supplied by the store for this attempt. Business authorization still belongs to the application. */
	readonly claim: Claim;
	/** Explicit effect recipient selected by the worker. */
	readonly effect?: EffectEmitter;
	/** Renew the durable attempt after a provider heartbeat. */
	readonly heartbeat?: () => Promise<void>;
}
/** Structural provider contract avoids a dependency cycle from workflow back to activity. */
export interface LocalActivity {
	/** Pinned definition kind, ID and version used for exact binding. */
	readonly definition: ActivityReference & {
		readonly resources: readonly ResourceDefinition[];
		readonly effects: readonly EffectDefinition[];
	};
	/** Validate and run one attempt through the activity package's joined resource and cleanup lifecycle. */
	invoke(options: InvocationType): Promise<unknown>;
}
