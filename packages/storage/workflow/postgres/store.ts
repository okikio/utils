/** The public contract of the PostgreSQL workflow store: the store, its transactions, receipts and open options. @module */
import * as telemetry from '@okikio/telemetry/instrument';
import type { TransactionSql } from 'postgres';
import type { Contract } from '@okikio/schema/codec';
import type { Claim, ExecutionStore, placement } from '@okikio/workflow';
import { type Source } from './connection.ts';
import type { DeliveryType, FanoutType } from './fanout.ts';
import type { KeyPolicyType, ScopePolicyType } from './limits.ts';
import type { AuditType, CancelFilterType, CancelResultType } from './controls.ts';
import type { Client, DefinitionType, InputType, PolicyType, ReferenceType, SubmitType } from '@okikio/workflow';

/**
 * A provider may still own these compute units. The worker may already be gone.
 * Use the immutable ID to locate and permanently stop that exact launch.
 */
export interface AllocationType extends Pick<Claim, 'jobId' | 'runId' | 'generation' | 'hostId' | 'hostGeneration'> {
	/** Provider launch key. Never reuse this identifier after a stop. */
	readonly id: string;
	/** Name of the controller that can attest to a final stop. */
	readonly provider: string;
	/** Original capacity owners and their generations, in root-first order. */
	readonly owners: readonly placement.BoundaryType[];
	/** Database time when the reservation was made, as an ISO timestamp. */
	readonly created: string;
}

/** A trusted controller's assertion that this launch has stopped and cannot restart. */
export interface StopType extends Pick<AllocationType, 'id' | 'provider'> {
	/** Stable, non-secret reference to the controller receipt. A PID or a timeout is insufficient. */
	readonly evidence: string;
}

/** Native Postgres.js transaction. It remains usable by domain SQL, not just the adapter. */
export type Transaction = TransactionSql;

/**
 * Identify one business write and describe how to read its result.
 * Reuse the same key, input, and contract on retry so a committed receipt can be recognized.
 */
export interface WriteOptions<Input, Value> {
	/** Stable key within this activity job. Reusing it with changed input or contract causes a conflict. */
	readonly key: string;
	/** Plain data used to fingerprint the write. Retries must supply the same data; do not pass live resources. */
	readonly input: Input;
	/**
	 * Schema or codec that encodes and validates the saved result. Keep the result within the policy byte
	 * limit.
	 */
	readonly result: Contract<unknown, Value>;
	/**
	 * Stable version for the meaning of this write. Defaults to `key`.
	 * Changing the result schema alone does not change the saved contract identity.
	 */
	readonly contract?: string;
}

/**
 * A saved write result. A newly returned receipt remains provisional until its enclosing transaction
 * commits.
 */
export interface ReceiptType<Value> {
	/** Validated committed value, or a provisional value until the enclosing transaction commits. */
	readonly value: Value;
}

/**
 * Read or save a result inside `store.transaction`.
 * Call `get()` before changing business data. If it returns a receipt, return that
 * receipt from the callback. Otherwise do the write and return `save(value)`.
 *
 * These methods accept calls only while the callback is running. Calls execute
 * in order and finish before commit or rollback. A failed call aborts the transaction
 * even if the callback catches its error or does not await its promise.
 */
export interface Receipt<Value> {
	/**
	 * Read this write's saved result in the current transaction. A miss means the application must do the
	 * write.
	 */
	get(): Promise<ReceiptType<Value> | undefined>;
	/** Validate and save a provisional receipt in this same native transaction, never in another connection. */
	save(value: Value): Promise<ReceiptType<Value>>;
}

/** One bounded maintenance pass. The budget counts every deleted runtime row, not only runs. */
export interface PruneResult {
	/** The deleted of this prune result. */
	readonly deleted: number;
	/** The runs of this prune result. */
	readonly runs: number;
	/** The families of this prune result. */
	readonly families: number;
	/** Another eligible family or a partly pruned family remains; concurrent maintenance can change this hint. */
	readonly more: boolean;
}

/**
 * Name one operation before any SQL runs. Include the operation and version in key.
 * Keep input stable on retry and include every value that affects the write.
 */
export interface JobRequest<Input> extends SubmitType {
	/** Durable request data, independent of the job input derived from the saved row. */
	readonly input: Input;
}

/** Borrow the transaction for this callback only. Await all work before returning. */
export interface JobTransaction<T, Input> {
	/** Native Postgres.js transaction or the SQL executor on another adapter. */
	readonly tx: T;
	/** Snapshot of the request data used to recognize retries. */
	readonly input: Input;
	/** Queue one job using the request scope, key and scheduling options. */
	submit<D extends DefinitionType>(definition: D, input: InputType<D>): Promise<ReferenceType>;
}

/** Use in(tx) to join a caller-owned transaction, or transaction to let this client own it. */
export interface Jobs<T> extends Client {
	/**
	 * Save application SQL, one job and the callback's durable result together.
	 * Resolves with the callback result after commit, even if no worker is running.
	 * Return the job reference from the callback to watch progress or wait for worker output later.
	 * A matching retry returns the stored result until the run is pruned. Changed input
	 * or policy raises admission_conflict. The same error prevents a new application
	 * write from attaching to a previously submitted job without a saved answer.
	 * Use different keys for different operations.
	 * Keep the callback short. PostgreSQL limits a lock wait to two seconds, a statement
	 * to five seconds and the transaction to ten seconds after checkout.
	 * Let failures escape. Failed submissions also abort when caught in the callback.
	 * On an uncertain commit, retry the identical request. Never perform remote writes here.
	 */
	transaction<Input, Result>(
		request: JobRequest<Input>,
		work: (context: JobTransaction<T, Input>) => Promise<Result>,
	): Promise<Result>;
}

/** A store returned by open, with a client factory bound to the same database. */
export interface JobStore<T = Transaction> extends Store<T> {
	/** Create one reusable client for jobs with the same retry and storage limits. */
	jobs(policy: PolicyType): Jobs<T>;
}

/**
 * Borrowed store with transactional domain writes. No pool is opened or migrated by construction. `T` is the
 * transaction domain SQL receives: the native Postgres.js transaction, or an `Executor` on another database.
 */
export interface Store<T = Transaction> extends ExecutionStore {
	/**
	 * Reserve the claim's compute slots before starting external work. Returns the same launch ID on retry.
	 * The provider must deduplicate starts by ID and prevent future starts once it acknowledges a stop.
	 * Without a controller, leave the reservation in place if a launch or stop is uncertain.
	 */
	allocate(claim: Claim, provider: string): Promise<string>;
	/** Read up to 100 unconfirmed launches. Pass the last ID as `after` and restart the scan on each pass. */
	allocations(options?: { after?: string; limit?: number }): Promise<readonly AllocationType[]>;
	/**
	 * Record a trusted provider's stop receipt. Repeating the exact receipt is safe.
	 * Only the controller should call this method. The store cannot independently observe external processes.
	 */
	confirmStopped(stop: StopType): Promise<void>;
	/** Take up to `limit` (1 to 64) jobs in one transaction. Always present on this store. */
	takeBatch: NonNullable<ExecutionStore['takeBatch']>;
	/** Pause future admissions of one run. Always present on this store. */
	pause: NonNullable<ExecutionStore['pause']>;
	/** Resume future admissions of one run. Always present on this store. */
	resume: NonNullable<ExecutionStore['resume']>;
	/**
	 * Set the fairness policy of one scope path, or of the namespace with `''`: its weight among siblings, `maxActive`,
	 * a start `rate`, `topBand` and `paused`. Fields left out go back to their defaults. A limit applies to the whole
	 * subtree in every band from the next claim on.
	 *
	 * With `audit`, the change writes a `changes` row, and a given `audit.revision` must equal the scope's current
	 * revision (0 for a scope without a policy) or the call fails with `control_conflict`. Returns the new revision.
	 */
	configureScope(scope: string, policy: ScopePolicyType, audit?: AuditType): Promise<{ revision: number }>;
	/**
	 * Set the limits of one constraint key, such as `host:example.com`: `maxActive`, a start `rate` and `paused`. `audit`
	 * works as in {@link configureScope}.
	 */
	configureConstraint(key: string, policy: KeyPolicyType, audit?: AuditType): Promise<{ revision: number }>;
	/**
	 * Stop new claims on one host's current generation, by host ID. Its running claims keep their leases. Fails with
	 * `not_found` for an unknown host.
	 */
	drainHost(id: string, audit: AuditType): Promise<{ generation: number }>;
	/**
	 * Accept a new run with the definition, input, policy, scope, priority and placement of a root run that completed,
	 * failed or was cancelled. The old run does not change, and its audit names the new run. Other runs fail with
	 * `control_closed`. A given `audit.revision` is checked against the run's control revision.
	 */
	rerun(ref: ReferenceType, audit: AuditType): Promise<ReferenceType>;
	/**
	 * Move one ready job of a run to another band, from 1 (first) to 5 (last). An operator may pass the scope's top band.
	 * The next claim reads the new band. A job that is not ready fails with `control_closed`.
	 */
	promote(
		ref: ReferenceType,
		job: string,
		band: 1 | 2 | 3 | 4 | 5,
		audit: AuditType,
	): Promise<{ readonly leaf: string }>;
	/**
	 * Cancel up to `limit` (1 to 1000) unfinished runs under a scope prefix, oldest first, each in its own transaction.
	 * With `dryRun`, only count them. Each cancellation records its actor, reason and batch ID in the run's audit.
	 * A failure can leave earlier cancellations committed without the final `changes` summary. Count again before retrying.
	 */
	cancelWhere(
		filter: CancelFilterType,
		options: AuditType & { readonly limit: number; readonly dryRun?: boolean },
	): Promise<CancelResultType>;
	/** Explicitly delete expired, wholly terminal families using a total row budget of 1..1000. */
	prune(options: { readonly limit: number }): Promise<PruneResult>;
	/**
	 * Admit one to sixteen named successors for a saved event in a single transaction.
	 * Retry with the same job, key and subscriber plan to recover the original references in name order.
	 * Changed plans fail with receipt_conflict. A refused admission rolls back the whole group.
	 */
	fanout<const D extends readonly DefinitionType[]>(
		claim: Claim | undefined,
		options: FanoutType<D>,
	): Promise<readonly DeliveryType[]>;
	/**
	 * Check the claim, then commit business SQL and its receipt together.
	 * The callback must return a receipt from its own `get()` or `save()` call.
	 * Wait for this method to succeed before treating a newly saved value as committed.
	 */
	transaction<Input, Value>(
		claim: Claim | undefined,
		options: WriteOptions<Input, Value>,
		callback: (tx: T, receipt: Receipt<Value>) => Promise<ReceiptType<Value>>,
	): Promise<ReceiptType<Value>>;
	/**
	 * Read an existing write receipt while this attempt has permission, before reopening source bytes or
	 * calling a receiver.
	 */
	getReceipt<Input, Value>(
		claim: Claim | undefined,
		options: WriteOptions<Input, Value>,
	): Promise<ReceiptType<Value> | undefined>;
}

/** Options for {@link open}. */
export interface OpenOptions<D extends Source> {
	/** The borrowed pool or database. The store never closes it. */
	readonly database: D;
	/** The namespace of this open options. */
	readonly namespace: string;
	/** Wake workers through `LISTEN`. Defaults to on for a Postgres.js pool, and must be off otherwise. */
	readonly notifications?: boolean;
	/** The instrument of this open options. */
	readonly instrument?: telemetry.Instrument;
	/** Settings of the fair claim. */
	readonly fairness?: FairnessOptionsType;
}

/**
 * Settings of the fair claim. Every `every`th pick of a store view first looks for the oldest ready job that has waited
 * longer than `ageLimitMs` and tries it before the usual weighted selection. Pauses, active limits and rates
 * still apply to every pick. Set `every` to 0 to turn the sweep off.
 */
export interface FairnessOptionsType {
	/** Picks between two sweeps. Default 16. */
	readonly every?: number;
	/** Wait after which a job counts as old. Default 60,000 ms. */
	readonly ageLimitMs?: number;
}
