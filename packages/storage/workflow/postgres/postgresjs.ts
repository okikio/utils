import { StoreSession } from './session.ts';
import {
	onResult,
	runAccept,
	runCheck,
	runDispose,
	runGet,
	runNext,
	runReport,
	runSend,
	runSubscribe,
} from './store-observations.ts';
import {
	runActivate,
	runAllocate,
	runAllocations,
	runConfirmStopped,
	runLeave,
	runRegister,
	runRenewHost,
	runTake,
	runTakeBatch,
} from './store-placement.ts';
import {
	readSteps,
	runBlock,
	runChoose,
	runCleanupScope,
	runComplete,
	runContinue,
	runFinish,
	runInstruction,
	runPark,
	runRecover,
	runRenew,
	runVerify,
} from './store-decisions.ts';
import {
	runCancel,
	runCancelWhere,
	runConfigureConstraint,
	runConfigureScope,
	runDrainHost,
	runGetReceipt,
	runPause,
	runPromote,
	runPrune,
	runRepair,
	runRerun,
	runResume,
	runTransaction,
} from './store-maintenance.ts';
/**
 * Save jobs and progress through a borrowed Postgres.js pool or `@okikio/sql` database. The application creates
 * and closes the pool. @module
 */
import type { EffectEncoded } from '@okikio/capability/effect';
import * as telemetry from '@okikio/telemetry/instrument';
import type { Sql } from 'postgres';

import { client } from '@okikio/workflow';
import type { ComputeType, EngineAffinityType, PolicyType } from '@okikio/workflow';
import { encode } from '@okikio/workflow/execution';
import type {
	ActivationType,
	AdmissionType,
	Claim,
	ContinuationType,
	ControlOptionsType,
	ControlType,
	DefinitionType,
	HostType,
	IdentityType,
	IntentType,
	JobType,
	OutcomeType,
	ReferenceType,
	SavedStep,
	SnapshotType,
} from '@okikio/workflow';
import { isClient } from '@okikio/sql/postgres/postgresjs';

import type { Database, Executor } from '@okikio/sql/postgres';
import { type DeliveryType, fanout, type FanoutType } from './fanout.ts';
import { type Source } from './connection.ts';
import type { AllocationType, Jobs, JobStore, StopType } from './store.ts';
import * as controls from './controls.ts';
import {
	type FairnessOptionsType,
	type OpenOptions,
	type PruneResult,
	type Receipt,
	type ReceiptType,
	type WriteOptions,
} from './store.ts';
import type { Tx } from './queries.ts';
import { transactions } from './transactions.ts';
import type { KeyPolicyType, ScopePolicyType } from './limits.ts';
export { migrate, migrationStatus, planMigrations } from './migrations.ts';
export type { MigrationPlanType, MigrationStatusType } from './migrations.ts';
export { begin } from './queries.ts';
export type { KeyPolicyType, ScopePolicyType } from './limits.ts';
export type {
	FairnessOptionsType,
	OpenOptions,
	PruneResult,
	Receipt,
	ReceiptType,
	Store,
	Transaction,
	WriteOptions,
} from './store.ts';

/**
 * Create a store view for one namespace. Borrow the application pool without querying, migrating, or

 * starting workers.

 */
export function open(options: OpenOptions<Sql>): JobStore;
/**
 * Create a store view on any `@okikio/sql` database, such as a `pg` pool bound by `@okikio/sql/postgres/pg`.
 * Domain SQL receives an `Executor`, and workers poll: `notifications` must stay off, since the port has no `LISTEN`.
 */
export function open(options: OpenOptions<Database>): JobStore<Executor>;
/** Bind the workflow store to the supplied database and options. */
export function open(options: OpenOptions<Source>): JobStore<Tx> {
	if (!options.namespace.trim() || options.namespace.length > 128) {
		throw new TypeError('Namespace must contain 1..128 characters.');
	}
	const pool = isClient(options.database);
	if (options.notifications && !pool) {
		throw new TypeError('Notifications need a Postgres.js pool; other databases poll.');
	}
	const every = options.fairness?.every ?? 16;
	const ageLimitMs = options.fairness?.ageLimitMs ?? 60_000;
	if (!Number.isSafeInteger(every) || every < 0) {
		throw new RangeError('fairness.every must be a whole number of 0 or more.');
	}
	if (!Number.isSafeInteger(ageLimitMs) || ageLimitMs < 0) {
		throw new RangeError('fairness.ageLimitMs must be a whole number of 0 or more.');
	}
	return new PostgresStore(
		options.database,
		options.namespace,
		options.notifications ?? pool,
		telemetry.get(options),
		Object.freeze({ every, ageLimitMs }),
	);
}

/** Save queue and progress changes. Closing this adapter view never closes the borrowed SQL pool. */
class PostgresStore implements JobStore<Tx> {
	readonly capabilities = Object.freeze([
		'postgres.transactions',
		'postgres.receipts',
		'reserved.successors',
		'workflow.activities',
		'workflow.children',
		'workflow.timers',
		'workflow.events',
		'workflow.controls',
		'workflow.resume',
		'workflow.steps',
		'workflow.cleanup',
		'workflow.continue',
		'effects.progress',
	]);
	readonly #session: StoreSession;
	readonly namespace: string;
	constructor(
		database: Source,
		namespace: string,
		notifications: boolean,
		instrument: telemetry.Instrument,
		fairness: Required<FairnessOptionsType>,
	) {
		this.namespace = namespace;
		this.#session = new StoreSession(database, namespace, notifications, instrument, fairness);
	}
	/** Keep the database and policy here. Each write gets a fresh registered transaction. */
	jobs(policy: PolicyType): Jobs<Tx> {
		const session = this.#session;
		session.assert();
		const jobs = client({ store: this, policy, instrument: session.instrument });
		return Object.freeze({ ...jobs, ...transactions(session, jobs, policy) });
	}
	/** Close this view's notification connections without closing the borrowed query pool. */
	[Symbol.asyncDispose](): Promise<void> {
		return runDispose(this.#session);
	}
	/** Own one notification connection for this subscription. Closing it also releases any reconnected session. */
	subscribe(notify: () => void): Promise<() => Promise<void>> {
		return runSubscribe(this.#session, notify);
	}

	/** Listen for a committed change to one result. The caller still reads and validates the saved row. */
	onResult(ref: ReferenceType, notify: () => void): () => void {
		return onResult(this.#session, ref, notify);
	}

	/** Find runnable work and saved deadlines for the slots this worker can fill. */
	next(options?: {
		readonly policyHashes?: readonly string[];
		readonly workflows?: readonly IdentityType[];
		readonly activities: readonly IdentityType[];
		readonly finalizers: readonly IdentityType[];
	}): Promise<number | undefined> {
		return runNext(this.#session, options);
	}
	/**
	 * Read the installed revision and required schema features before declaring this store ready. No
	 * migration runs implicitly.
	 */
	check(signal?: AbortSignal): Promise<void> {
		return runCheck(this.#session, signal);
	}
	/** Admit a root request or a guarded successor, optionally in the caller's own transaction. */
	accept(input: AdmissionType, native?: unknown): Promise<ReferenceType> {
		return runAccept(this.#session, input, native);
	}
	/**
	 * Read a saved run and bounded progress observations after checking its exact reference. Intended
	 * success can precede required finalization.
	 */
	get(
		ref: ReferenceType,
		options: { readonly children?: boolean; readonly resultOnly?: boolean } = {},
	): Promise<SnapshotType> {
		return runGet(this.#session, ref, options);
	}
	/** Persist a bounded latest report under the same attempt check used for business writes. */
	report(claim: Claim, effect: EffectEncoded, sequence: number): Promise<void> {
		return runReport(this.#session, claim, effect, sequence);
	}
	/** Retain early delivery. The run lock serializes delivery, wait installation, timeout, and cancellation. */
	send(ref: ReferenceType, event: string, key: string, value: ReturnType<typeof encode>): Promise<void> {
		return runSend(this.#session, ref, event, key, value);
	}

	/**

	 * Publish one executor lifetime with its definitions and limits. Replacement gets a new generation

	 * so old claims cannot act as the new host.

	 */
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
	): Promise<HostType> {
		return runRegister(this.#session, id, definitions, engine, capacity, leaseMs, registration);
	}
	/**
	 * Extend a live host registration, using the database clock.
	 * The generation check rejects a replaced host. Expiry cannot be undone by renewal.
	 * Renew this registration before renewing the attempts that depend on it.
	 */
	renewHost(host: HostType, leaseMs: number): Promise<void> {
		return runRenewHost(this.#session, host, leaseMs);
	}
	/** Stop admission for this generation only; an older host cannot drain its replacement. */
	leave(host: HostType): Promise<void> {
		return runLeave(this.#session, host);
	}
	/**
	 * Claim a ready workflow turn only when the current host has activation capacity. The transaction
	 * records permission before the worker rebuilds code.
	 */
	activate(host: HostType, definitions: readonly IdentityType[]): Promise<ActivationType | undefined> {
		return runActivate(this.#session, host, definitions);
	}
	/**
	 * Reserve one eligible activity and all required ancestor capacity in one transaction. Competing hosts
	 * must not each admit against the same free slot. This is `takeBatch()` with a limit of one.
	 */
	take(host: HostType, definitions: readonly IdentityType[], finalizer?: boolean): Promise<JobType | undefined> {
		return runTake(this.#session, host, definitions, finalizer);
	}
	/**
	 * Reserve up to `limit` eligible activities in one transaction, so a host with many free slots fills them with
	 * one round trip of locks and checks instead of one per job.
	 *
	 * Locks, in this order: share locks on the host's compute ancestors and host row (lockHost), the host's
	 * slot check, the candidate runs (skipping runs another claim holds), then free capacity units of each ancestor
	 * that declares a capacity, root first (lockUnits). Units are separate rows, so hosts under one shared node lock
	 * different units and claim at the same time. The batch never takes more jobs than the host's free slots or the
	 * units it locked on any ancestor.
	 */
	takeBatch(
		host: HostType,
		definitions: readonly IdentityType[],
		options: { readonly limit: number; readonly finalizer?: boolean; readonly wait?: boolean },
	): Promise<readonly JobType[]> {
		return runTakeBatch(this.#session, host, definitions, options);
	}
	/** A committed reservation must precede every external start, including a retry after a lost response. */
	allocate(claim: Claim, provider: string): Promise<string> {
		return runAllocate(this.#session, claim, provider);
	}

	/** Unconfirmed launches remain visible after a run is pruned or the original worker disappears. */
	allocations(
		{ after, limit = 100 }: { after?: string; limit?: number } = {},
	): Promise<readonly AllocationType[]> {
		return runAllocations(this.#session, { after, limit });
	}

	/** The controller can finish after the worker loses its claim, even from another store view. */
	confirmStopped({ id, provider, evidence }: StopType): Promise<void> {
		return runConfirmStopped(this.#session, { id, provider, evidence });
	}
	/**
	 * Extend a live activation or activity claim after checking its host and run.
	 * An activity keeps its original deadline: renewal extends permission to work,
	 * but does not grant more total time to finish the attempt.
	 */
	renew(claim: Claim): Promise<void> {
		return runRenew(this.#session, claim);
	}
	/**
	 * Return a completed step during replay, or save its requested work and waiting state together.
	 * A job cannot become visible without its instruction. A worker result cannot be lost to a later waiting update.
	 * The shared run lock orders those changes even when different containers advance and complete the work.
	 *
	 * With `park: false`, Postgres.js can send a local step's lock and conditional insert together.
	 * The insert checks the lease and remaining budget after the lock. Each answer commits on its own.
	 * If the connection fails before the reply, replay the same path to discover whether the answer was saved.
	 */
	instruction(
		activation: ActivationType,
		intent: IntentType,
		options = { park: true },
	): Promise<OutcomeType | undefined> {
		return runInstruction(this.#session, activation, intent, options);
	}
	/** Snapshot a single activation without keeping a transaction open during replay. */
	readSteps(activation: ActivationType): Promise<readonly SavedStep[]> {
		return readSteps(this.#session, activation);
	}
	/** Publish eligible siblings only after replay has checked their saved history. */
	publish(activation: ActivationType, pending: readonly string[], requests: readonly IntentType[]): Promise<void> {
		return runPark(this.#session, activation, pending, requests);
	}
	/** No completion can fall between the final check and the saved waiting state. */
	park(activation: ActivationType, pending: readonly string[]): Promise<void> {
		return runPark(this.#session, activation, pending);
	}
	/** A removed nested step must block replay just like a removed root step. */
	verify(activation: ActivationType, parent: string, instructions: number): Promise<void> {
		return runVerify(this.#session, activation, parent, instructions);
	}

	/** Winner selection and permission revocation share the parent run lock with activity writes. */
	choose(activation: ActivationType, path: string, key: string): Promise<string> {
		return runChoose(this.#session, activation, path, key);
	}

	/** Save a bounded continuation and finish this segment's cleanup before publishing its successor. */
	continue(activation: ActivationType, request: ContinuationType, instructions: number): Promise<void> {
		return runContinue(this.#session, activation, request, instructions);
	}
	/** Verify the complete root instruction count before freezing the workflow intended exit. */
	finish(activation: ActivationType, outcome: OutcomeType, instructions: number): Promise<void> {
		return runFinish(this.#session, activation, outcome, instructions);
	}
	/** Close a branch without closing the run. Registrations are durable before this method can start them. */
	cleanupScope(activation: ActivationType, parent: string): Promise<boolean> {
		return runCleanupScope(this.#session, activation, parent);
	}
	/** Persist a blocking reason only while this activation still holds the live claim. */
	block(activation: ActivationType, reason: string): Promise<void> {
		return runBlock(this.#session, activation, reason);
	}
	/** Validate live permission and persist the attempt result plus its next action in the same transaction. */
	complete(
		job: JobType,
		outcome: OutcomeType,
		disposition: 'transient' | 'permanent' | 'unknown',
	): Promise<void> {
		return runComplete(this.#session, job, outcome, disposition);
	}
	/**
	 * Rebuild progress from saved rows after process loss. A live JS timer or notification is never required.
	 * First expire abandoned attempts, then wake workflow advances, due timers, and child waits.
	 * Retry only activities whose saved rules allow repetition; otherwise retain a blocked result for inspection.
	 */
	recover(limit: number): Promise<void> {
		return runRecover(this.#session, limit);
	}
	/** Pause future admissions without revoking already granted execution permission. */
	pause(ref: ReferenceType, options: ControlOptionsType): Promise<ControlType> {
		return runPause(this.#session, ref, options);
	}
	/** Resume future admissions; blocked repair requirements remain unchanged. */
	resume(ref: ReferenceType, options: ControlOptionsType): Promise<ControlType> {
		return runResume(this.#session, ref, options);
	}
	/** Set the fairness policy of one scope path, or of the namespace with `''`. See {@link Store.configureScope}. */
	configureScope(
		scope: string,
		policy: ScopePolicyType,
		audit?: controls.AuditType,
	): Promise<{ revision: number }> {
		return runConfigureScope(this.#session, scope, policy, audit);
	}
	/** Set the limits of one constraint key. See {@link Store.configureConstraint}. */
	configureConstraint(
		key: string,
		policy: KeyPolicyType,
		audit?: controls.AuditType,
	): Promise<{ revision: number }> {
		return runConfigureConstraint(this.#session, key, policy, audit);
	}
	/** Stop new claims on one host by ID. See {@link Store.drainHost}. */
	drainHost(id: string, audit: controls.AuditType): Promise<{ generation: number }> {
		return runDrainHost(this.#session, id, audit);
	}
	/** Run an ended root run again as a new run. See {@link Store.rerun}. */
	rerun(ref: ReferenceType, audit: controls.AuditType): Promise<ReferenceType> {
		return runRerun(this.#session, ref, audit);
	}
	/** Move one ready job to another band. See {@link Store.promote}. */
	promote(
		ref: ReferenceType,
		job: string,
		band: 1 | 2 | 3 | 4 | 5,
		audit: controls.AuditType,
	): Promise<{ readonly leaf: string }> {
		return runPromote(this.#session, ref, job, band, audit);
	}
	/** Cancel the unfinished runs that match a filter. See {@link Store.cancelWhere}. */
	cancelWhere(
		filter: controls.CancelFilterType,
		options: controls.AuditType & { readonly limit: number; readonly dryRun?: boolean },
	): Promise<controls.CancelResultType> {
		return runCancelWhere(this.#session, filter, options);
	}
	/** Preserve every member until the whole terminal family has outlived all promised retention windows. */
	prune(options: { readonly limit: number }): Promise<PruneResult> {
		return runPrune(this.#session, options);
	}
	/**
	 * Record a cancellation request only while the run can still change its intended outcome. Already
	 * settling or continued work reports too_late.
	 */
	cancel(ref: ReferenceType, reason: string): Promise<'requested' | 'too_late'> {
		return runCancel(this.#session, ref, reason);
	}
	/**
	 * Grant bounded extra attempts at an inspected recovery epoch; preserve pinned history limits and
	 * evidence that needs reconciliation.
	 */
	repair(
		ref: ReferenceType,
		options: { readonly actor: string; readonly reason: string; readonly epoch: number; readonly attempts: number },
	): Promise<void> {
		return runRepair(this.#session, ref, options);
	}
	/** Return the group's references only after its admissions and receipt commit together. */
	fanout<const D extends readonly DefinitionType[]>(
		claim: Claim | undefined,
		options: FanoutType<D>,
	): Promise<readonly DeliveryType[]> {
		return fanout(this, this.#session.scope, claim, options);
	}
	/** Validate current attempt permission before looking up a committed write result for retry reconciliation. */
	getReceipt<Input, Value>(
		claim: Claim | undefined,
		options: WriteOptions<Input, Value>,
	): Promise<ReceiptType<Value> | undefined> {
		return runGetReceipt(this.#session, claim, options);
	}
	/**
	 * Record the duration and outcome of a guarded write, including rollback on failure.
	 * Telemetry observes the write; the transaction remains the source of its result.
	 */
	transaction<Input, Value>(
		claim: Claim | undefined,
		options: WriteOptions<Input, Value>,
		callback: (tx: Tx, receipt: Receipt<Value>) => Promise<ReceiptType<Value>>,
	): Promise<ReceiptType<Value>> {
		return runTransaction(this.#session, claim, options, callback);
	}
}
