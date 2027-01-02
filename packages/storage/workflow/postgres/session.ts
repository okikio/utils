import { readReceipt } from './receipts.ts';
import type { Sql } from 'postgres';
import { type CompiledType, toQuery } from '@okikio/sql/postgres';
import * as telemetry from '@okikio/telemetry/instrument';
import * as codec from '@okikio/schema/codec';
import { ExecutionError, placement } from '@okikio/workflow';
import {
	address,
	ControlOptionsSchema,
	decode,
	encode,
	fingerprint,
	identity,
	ReferenceSchema,
} from '@okikio/workflow/execution';
import type {
	AttemptType,
	Claim,
	ControlOptionsType,
	ControlType,
	HostType,
	IdentityType,
	JobType,
	OutcomeType,
	ReferenceType,
} from '@okikio/workflow';
import { type Source } from './connection.ts';
import { cleanups, history, type hosts, jobs, type maintenance, runs, shared } from './statements/mod.ts';
import * as controls from './controls.ts';
import { type FairnessOptionsType, type Receipt, type ReceiptType, type WriteOptions } from './store.ts';
import {
	exec,
	type GuardType,
	on,
	one,
	RunSchema,
	type RunType,
	terminal,
	transact,
	transactions,
	type Tx,
} from './queries.ts';
import { holdBorrow, lockBorrow, lockHost, readRun, referenceOf, type StoreScopeType } from './admission.ts';
import { exitRun } from './finish.ts';
import { type CandidateType } from './claim.ts';

/** Apply the same transaction-local timeouts before either path takes a lock.
 * Only the compiled statement is shared. Each transaction runs it again. */
export const timeouts = toQuery(shared.limits());

/** One private authority for database access, issued claims and transaction guards. */
class StoreSession {
	/** A worker alternates regular and cleanup polls. Keep at most one query per lane selection. */
	readonly polls = new Map<boolean | undefined, {
		key: string;
		statement: ReturnType<typeof hosts.poll>;
		query: CompiledType;
	}>();
	/** Retain one compiled deadline query per store. Never retain its result or the caller's filter object. */
	deadline?: {
		key: string;
		statement: ReturnType<typeof maintenance.next>;
		query: CompiledType;
	};
	readonly namespace: string;
	/** Borrowed query pool or database. Disposal closes this view and its listeners, never this pool. */
	database: Source;
	/** Reject new work on this view after disposal starts; the caller still owns the pool. */
	closed = false;
	/** When disabled, subscriptions do not acquire a LISTEN connection and callers can poll. */
	notifications: boolean;
	instrument: telemetry.Instrument;
	/** Close callbacks for the LISTEN connections owned by this view. */
	subscriptions = new Set<() => Promise<void>>();
	/** All result channels for this view share one lazy listener, separate from the borrowed query pool. */
	results?: Sql;
	/**
	 * Only claims created by this store can authorize writes. A guessed job ID or copied fields are
	 * insufficient.
	 */
	claims = new WeakSet<Claim>();
	/** The namespace and instrument that the shared store functions use. */
	readonly scope: StoreScopeType;
	/** Age sweep settings of the fair claim. */
	readonly fairness: Required<FairnessOptionsType>;
	/** Picks this view has made, for the age sweep. */
	picks = 0;
	/** Moving average held time per lane, for the settle correction. */
	readonly expected = new Map<string, number>();
	constructor(
		database: Source,
		namespace: string,
		notifications: boolean,
		instrument: telemetry.Instrument,
		fairness: Required<FairnessOptionsType>,
	) {
		this.fairness = fairness;
		this.instrument = instrument;
		this.database = database;
		this.notifications = notifications;
		this.namespace = namespace;
		this.scope = Object.freeze({ namespace, instrument });
	}

	/** Reject new work after disposal; an open application pool does not reopen this view. */
	assert(): void {
		if (this.closed) throw new ExecutionError('store_closed');
	}
	/**
	 * Run an adapter operation on one connection with finite SQL and lock waits.
	 * The transaction timeout also covers time spent awaiting application code.
	 * These limits belong to this transaction and do not change the borrowed pool defaults.
	 * They start after connection admission and require a responsive server. The
	 * application owns pool queue limits and transport failure detection.
	 */
	transaction<Value>(callback: (transaction: Tx) => Promise<Value>, mode: 'join' | 'submit' = 'join'): Promise<Value> {
		this.assert();
		return transact(this.database, mode, async (transaction) => {
			// Locks and transactions are bounded even if a caller waits inside its callback.
			await on(transaction).run(timeouts);
			return await callback(transaction);
		});
	}
	/** Accept only a live transaction opened by begin() on this exact borrowed pool. */
	native(input: unknown): Tx {
		if ((typeof input !== 'function' && typeof input !== 'object') || input === null) {
			throw new ExecutionError('transaction_binding');
		}
		const entry = transactions.get(input);
		if (!entry?.active || entry.database !== this.database) throw new ExecutionError('transaction_binding');
		return input as Tx;
	}
	/** Reject malformed references and references owned by another namespace. */
	reference(ref: ReferenceType): void {
		this.assert();
		if (ReferenceSchema.parse(ref).namespace !== this.namespace) throw new ExecutionError('reference_conflict');
	}
	/** Require the saved scope and exact definition as well as the namespace and UUID checked by the caller. */
	matches(run: RunType, ref: ReferenceType): void {
		if (address(referenceOf(this.scope, run).definition) !== address(ref.definition) || run.scope !== ref.scope) {
			throw new ExecutionError('reference_conflict');
		}
	}
	/**
	 * Create and retain an object-identity permission token; copying its public fields cannot authorize
	 * adapter writes.
	 */
	claim(run: RunType, jobId: string, generation: number, sequence: number, host: HostType): Claim {
		const claim = Object.freeze({
			runId: run.id,
			jobId,
			epoch: run.epoch,
			generation,
			sequence,
			hostId: host.id,
			hostGeneration: host.generation,
		});
		this.claims.add(claim);
		return claim;
	}
	/**
	 * Take one candidate under its run lock: claim the job, start its attempt and hold its session borrow. Returns
	 * `undefined` when another claim holds the run, the run cannot work now, or the job's session has no free borrow.
	 */
	async takeOne(transaction: Tx, host: HostType, candidate: CandidateType): Promise<JobType | undefined> {
		const locked = await one(transaction, runs.run(this.namespace, candidate.run).for({ skipLocked: true }));
		if (!locked) return;
		const run = RunSchema.parse(locked);
		const job = await one(transaction, jobs.due(this.namespace, candidate.id));
		if (
			!job || !['waiting', 'ready', 'advancing', 'settling'].includes(run.state) ||
			(run.control.paused && !job.finalizer)
		) return;
		const location = job.location == null ? undefined : placement.StoredSelectionSchema.parse(job.location);
		// A session that is busy now passes this job over; its run lock is dropped at commit.
		const borrow = location?.session === undefined
			? undefined
			: await lockBorrow(this.scope, transaction, location.session);
		if (location?.session !== undefined && borrow === undefined) return;
		const originPath = job.path.startsWith('cleanup:') ? job.path.slice(8) : job.path;
		// Direct activity submissions have no scheduling instruction. Their admission belongs to the run.
		const rootActivity = run.kind === 'activity' && job.path === 'root';
		const origin = rootActivity
			? undefined
			: await one(transaction, history.instruction(this.namespace, run.id, originPath));
		const admission = origin?.fingerprint ?? locked.fingerprint;
		const rules = job.rules as AttemptType;
		const generation = job.generation + 1;
		const sequence = job.sequence + 1;
		await exec(
			transaction,
			jobs.claim(this.namespace, job.id, {
				generation,
				sequence,
				host: host.id,
				hostGeneration: host.generation,
				lease: run.policy.claims.leaseMs,
				deadline: rules.deadlineMs,
			}),
		);
		await exec(transaction, jobs.start(this.namespace, job.id, generation, sequence));
		const claim = this.claim(run, job.id, generation, sequence, host);
		if (borrow !== undefined) await holdBorrow(this.scope, transaction, location!.session!, borrow, claim);
		return {
			claim,
			ref: referenceOf(this.scope, run),
			trace: run.trace,
			input: job.input as ReturnType<typeof encode>,
			// Preserve the activity-specific intersection, which can be narrower than its parent run.
			...(location === undefined ? {} : { location }),
			policy: run.policy,
			definition: identity(job.definition as IdentityType),
			attempt: rules,
			path: job.path,
			fingerprint: admission,
		};
	}
	/**
	 * Check that this attempt still has permission before any application row can change.
	 * Lock worker registration, run, then job. Cancellation and replacement wait for these locks.
	 * A permitted write may finish while holding them even if its lease time passes before commit.
	 * A later write with the old permission is rejected. Keep application row locks after this check.
	 */
	async guard(transaction: Tx, claim: Claim | undefined, activation = false): Promise<GuardType> {
		// Object identity proves that this view issued the claim; copied fields do not grant permission.
		if (!claim || !this.claims.has(claim)) throw new ExecutionError('claim_binding');
		await lockHost(this.scope, transaction, { id: claim.hostId, generation: claim.hostGeneration });
		const run = await readRun(this.scope, transaction, claim.runId, true);
		if (run.epoch !== claim.epoch || terminal.includes(run.state) || run.state === 'blocked') {
			throw new ExecutionError('stale_claim');
		}
		// A workflow activation owns the run itself. An activity attempt owns a separate job row.
		if (activation) {
			const valid = await one(
				transaction,
				runs.activation(this.namespace, run.id, {
					generation: claim.generation,
					host: claim.hostId,
					hostGeneration: claim.hostGeneration,
				}),
			);
			if (!valid) throw new ExecutionError('stale_claim');
			return { run, job: undefined };
		}
		const job = await one(
			transaction,
			jobs.guard(this.namespace, {
				job: claim.jobId,
				run: run.id,
				generation: claim.generation,
				host: claim.hostId,
				hostGeneration: claim.hostGeneration,
			}),
		);
		if (!job || (run.state === 'settling' && !job.finalizer)) throw new ExecutionError('stale_claim');
		return { run, job };
	}
	/**
	 * Compare the inspected revision under the run lock and save operator attribution with an actual
	 * pause/resume change.
	 */
	async control(ref: ReferenceType, input: ControlOptionsType, paused: boolean): Promise<ControlType> {
		this.reference(ref);
		const options = ControlOptionsSchema.parse(input);
		return await this.transaction(async (transaction) => {
			const run = await readRun(this.scope, transaction, ref.id, true);
			this.matches(run, ref);
			if (run.control.revision !== options.revision) throw new ExecutionError('control_conflict');
			if (run.outcome !== null || terminal.includes(run.state)) throw new ExecutionError('control_closed');
			if (run.control.paused === paused) return run.control;
			const revision = run.control.revision + 1;
			await exec(transaction, runs.control(this.namespace, run.id, paused, revision));
			await exec(
				transaction,
				cleanups.decide({
					namespace: this.namespace,
					id: crypto.randomUUID(),
					run: run.id,
					epoch: run.epoch,
					actor: options.actor,
					reason: options.reason,
					action: paused ? 'pause' : 'resume',
				}),
			);
			return { paused, revision };
		});
	}
	/** The store parts the operator controls use. */
	controls(): controls.ControlHostType {
		return {
			scope: this.scope,
			transaction: (work) => this.transaction(work),
			reference: (ref) => this.reference(ref),
			matches: (run, ref) => this.matches(run, ref),
			cancel: (ref, by, batch) => this.cancelRun(ref, by.reason, { actor: by.actor, batch }),
		};
	}

	/** Keep a bulk operator's decision and its effect in one transaction, even if the next run fails. */
	async cancelRun(
		ref: ReferenceType,
		reason: string,
		operator?: { readonly actor: string; readonly batch: string },
	): Promise<'requested' | 'too_late'> {
		this.reference(ref);
		return await this.transaction(async (transaction) => {
			const run = await readRun(this.scope, transaction, ref.id, true);
			this.matches(run, ref);
			if (
				run.state === 'settling' || terminal.includes(run.state) || run.outcome !== null || run.continuation !== null
			) return 'too_late';
			const outcome: OutcomeType = { type: 'cancelled', reason: reason.slice(0, 2048) };
			if (operator) {
				await exec(
					transaction,
					cleanups.decide({
						namespace: this.namespace,
						id: crypto.randomUUID(),
						run: run.id,
						epoch: run.epoch,
						actor: operator.actor,
						reason,
						action: `cancel:${operator.batch}`,
					}),
				);
			}
			await exec(transaction, jobs.cancelAttempts(this.namespace, run.id, outcome));
			await exec(transaction, jobs.cancel(this.namespace, run.id, outcome));
			await exitRun(this.scope, transaction, run, outcome);
			return 'requested';
		});
	}

	/**
	 * Keep the application write and its receipt in one transaction.
	 * First lock and check the claim. Then run the callback and finish every receipt
	 * operation it started. Only a receipt issued here may be returned for commit.
	 * A receipt operation that fails makes the write fail even if the callback caught it.
	 */
	async write<Input, Value>(
		claim: Claim | undefined,
		options: WriteOptions<Input, Value>,
		callback: (transaction: Tx, receipt: Receipt<Value>) => Promise<ReceiptType<Value>>,
	): Promise<ReceiptType<Value>> {
		return await this.transaction(async (transaction) => {
			const { run } = await this.guard(transaction, claim);
			const write = { ...options, input: decode(encode(options.input, run.policy.limits.inputBytes)) };
			// Track issued objects, not matching shapes: a caller cannot fabricate proof of a saved write.
			const receipts = new WeakSet<ReceiptType<Value>>();
			let active = true;
			let pending = Promise.resolve();
			let failed: { readonly reason: unknown } | undefined;
			/**
			 * Queue receipt operations on this transaction's single connection.
			 * Keep the first failure so a later operation cannot hide it. The queue tail
			 * settles without rejecting; the callback exit checks that saved failure.
			 * Once the callback exits, reject new operations but finish those already queued.
			 */
			const admit = <Result>(operation: () => Promise<Result>): Promise<Result> => {
				if (!active) return Promise.reject(new ExecutionError('receipt_closed'));
				const result = pending.then(() => {
					if (failed !== undefined) throw failed.reason;
					return operation();
				});
				pending = result.then(() => {}, (reason) => {
					failed ??= { reason };
				});
				return result;
			};
			const receipt: Receipt<Value> = Object.freeze({
				get: () =>
					admit(async () => {
						const prior = await readReceipt(this.scope, transaction, claim!, write);
						if (prior !== undefined) {
							this.instrument.notice('postgres.workflow.receipt.reused', { job_id: claim?.jobId });
							receipts.add(prior);
						}
						return prior;
					}),
				save: (input: Value) =>
					admit(async () => {
						const wire = await codec.write(write.result, input);
						const encoded = encode(wire, run.policy.limits.resultBytes);
						const previous = await readReceipt(this.scope, transaction, claim!, write, encoded);
						if (previous !== undefined) {
							receipts.add(previous);
							return previous;
						}
						await exec(
							transaction,
							cleanups.save({
								namespace: this.namespace,
								job: claim!.jobId,
								key: write.key,
								contract: write.contract ?? write.key,
								fingerprint: await fingerprint(write.input),
								value: encoded,
							}),
						);
						const saved = Object.freeze({ value: await codec.read(write.result, decode(encoded)) });
						receipts.add(saved);
						return saved;
					}),
			});
			let result: ReceiptType<Value>;
			try {
				result = await callback(transaction, receipt);
			} finally {
				// Close admission before waiting, so retained receipt methods cannot extend the transaction.
				active = false;
				// Encoders and decoders are allowed to suspend. Even a dropped save()
				// promise must finish while this exact transaction still owns its SQL.
				await pending;
			}
			if (failed !== undefined) throw failed.reason;
			// Only get() or save() on this receipt can supply the callback result.
			if (!receipts.has(result)) throw new ExecutionError('receipt_return');
			return result;
		});
	}
}
export { StoreSession };
