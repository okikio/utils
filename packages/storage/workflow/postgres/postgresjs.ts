/**
 * Save jobs and progress through a borrowed Postgres.js pool or `@okikio/sql` database. The application creates
 * and closes the pool. @module
 */
import type { EffectEncoded } from '@okikio/capability/effect';
import * as telemetry from '@okikio/telemetry/instrument';
import postgresjs from 'postgres';
import type { Options, Sql } from 'postgres';
import * as codec from '@okikio/schema/codec';

import * as record from '@okikio/collection/record';
import { ExecutionError, partition, placement } from '@okikio/workflow';
import type { ComputeType, EngineAffinityType } from '@okikio/workflow';
import {
	address,
	ControlOptionsSchema,
	decode,
	encode,
	fingerprint,
	identity,
	OutcomeSchema,
	ReferenceSchema,
} from '@okikio/workflow/execution';
import type {
	ActivationType,
	AdmissionType,
	AttemptType,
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
	SnapshotType,
} from '@okikio/workflow';
import * as sql from '@okikio/sql/postgres';
import { isClient } from '@okikio/sql/postgres/postgresjs';

import * as tables from './schema/mod.ts';
import type { Database, Executor } from '@okikio/sql/postgres';
import { type DeliveryType, fanout, type FanoutType } from './fanout.ts';
import { type Source } from './connection.ts';
import type { AllocationType, StopType } from './store.ts';
import {
	allocations,
	capacity,
	cleanups,
	history,
	hosts,
	jobs,
	maintenance,
	operations,
	runs,
	shared,
} from './statements/mod.ts';
import { days as aggregateDays } from './dispatches.ts';
import * as continuation from './continuation.ts';
import * as controls from './controls.ts';
import {
	type FairnessOptionsType,
	type OpenOptions,
	type PruneResult,
	type Receipt,
	type ReceiptType,
	type Store,
	type WriteOptions,
} from './store.ts';
import {
	begin,
	exec,
	type GuardType,
	iso,
	on,
	one,
	rows,
	RunSchema,
	type RunType,
	terminal,
	transactions,
	type Tx,
} from './queries.ts';
import {
	acceptQueued,
	checkBudget,
	checkCapacity,
	holdBorrow,
	lockBorrow,
	lockHost,
	lockPlacement,
	lockUnits,
	MaximumUnits,
	readReceipt,
	readRun,
	referenceOf,
	type StoreScopeType,
	syncUnits,
} from './admission.ts';
import { applyOutcome, exitRun, finishCleanup, recordOutcome, settleRun, startCleanup } from './finish.ts';
import { saveInstruction } from './instructions.ts';
import type { KeyPolicyType, ScopePolicyType } from './limits.ts';
import { type CandidateType, fairBatch, frontier, nextRun, refund, settle } from './claim.ts';
import { lane } from './fairness.ts';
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
export function open(options: OpenOptions<Sql>): Store;
/**
 * Create a store view on any `@okikio/sql` database, such as a `pg` pool bound by `@okikio/sql/postgres/pg`.
 * Domain SQL receives an `Executor`, and workers poll: `notifications` must stay off, since the port has no `LISTEN`.
 */
export function open(options: OpenOptions<Database>): Store<Executor>;
export function open(options: OpenOptions<Source>): Store<Tx> {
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

/** Null keeps unrestricted hosts compatible. Malformed data must never expand a host’s eligibility. */
function policyHashes(value: unknown): string[] | undefined {
	if (value === null) return undefined;
	if (!Array.isArray(value) || !value.every((hash) => typeof hash === 'string')) {
		throw new ExecutionError('policy_binding', 'Invalid worker policy fingerprints.');
	}
	return value;
}

/** Save queue and progress changes. Closing this adapter view never closes the borrowed SQL pool. */
class PostgresStore implements Store<Tx> {
	readonly namespace: string;
	readonly capabilities = Object.freeze([
		'postgres.transactions',
		'postgres.receipts',
		'reserved.successors',
		'workflow.activities',
		'workflow.children',
		'workflow.timers',
		'workflow.events',
		'workflow.controls',
		'workflow.cleanup',
		'workflow.continue',
		'effects.progress',
	]);
	/** Borrowed query pool or database. Disposal closes this view and its listeners, never this pool. */
	#database: Source;
	/** Reject new work on this view after disposal starts; the caller still owns the pool. */
	#closed = false;
	/** When disabled, subscriptions do not acquire a LISTEN connection and callers can poll. */
	#notifications: boolean;
	#instrument: telemetry.Instrument;
	/** Close callbacks for the LISTEN connections owned by this view. */
	#subscriptions = new Set<() => Promise<void>>();
	/**
	 * Only claims created by this store can authorize writes. A guessed job ID or copied fields are
	 * insufficient.
	 */
	#claims = new WeakSet<Claim>();
	/** The namespace and instrument that the shared store functions use. */
	readonly #scope: StoreScopeType;
	/** Age sweep settings of the fair claim. */
	readonly #fairness: Required<FairnessOptionsType>;
	/** Picks this view has made, for the age sweep. */
	#picks = 0;
	/** Moving average held time per lane, for the settle correction. */
	readonly #expected = new Map<string, number>();
	constructor(
		database: Source,
		namespace: string,
		notifications: boolean,
		instrument: telemetry.Instrument,
		fairness: Required<FairnessOptionsType>,
	) {
		this.#fairness = fairness;
		this.#instrument = instrument;
		this.#database = database;
		this.#notifications = notifications;
		this.namespace = namespace;
		this.#scope = Object.freeze({ namespace, instrument });
	}
	/** Close this view's notification connections without closing the borrowed query pool. */
	async [Symbol.asyncDispose](): Promise<void> {
		this.#closed = true;
		await Promise.all([...this.#subscriptions].map((close) => close()));
	}
	/** Own one notification connection for this subscription. Closing it also releases any reconnected session. */
	async subscribe(notify: () => void): Promise<() => Promise<void>> {
		this.#assert();
		if (!this.#notifications || !isClient(this.#database)) {
			// Without LISTEN, new work waits for the worker's idle scan (pollIntervalMs). Say so once per subscription,
			// so a steady one-second delay has a visible cause.
			this.#instrument.notice('workflow.notifications', {
				state: 'off',
				reason: this.#notifications ? 'unsupported_client' : 'disabled',
			}, 'warning');
			return async () => {};
		}
		let active = true;
		// Postgres.js itself clones these parsed options for LISTEN. Its public constructor
		// type omits parsed host/port arrays, so keep this adaptation at the driver boundary.
		const options = (this.#database as Sql).options;
		const listener = postgresjs({ ...options, max: 1, onclose() {} } as unknown as Options<Record<string, never>>);
		/** Release this subscription once, including after LISTEN reconnects. */
		const close = async () => {
			if (!active) return;
			active = false;
			this.#subscriptions.delete(close);
			await listener.end({ timeout: 1 });
		};
		this.#subscriptions.add(close);
		try {
			await listener.listen('utils_workflow', (namespace) => {
				if (active && namespace === this.namespace) notify();
			}, () => {
				if (active) notify();
			});
			this.#assert();
			return close;
		} catch (error) {
			await close();
			throw error;
		}
	}

	/** Find runnable work and saved deadlines for the slots this worker can fill. */
	async next(options?: {
		readonly policyHashes?: readonly string[];
		readonly workflows?: readonly IdentityType[];
		readonly activities: readonly IdentityType[];
		readonly finalizers: readonly IdentityType[];
	}): Promise<number | undefined> {
		this.#assert();
		const found = (await one(this.#database, maintenance.next(this.namespace, options)))!;
		if (found.due === null) return undefined;
		// Round up to whole milliseconds, never below zero, as the deadline's distance from database time.
		const distance = Number(found.due.epochNanoseconds - found.now.epochNanoseconds) / 1_000_000;
		return Math.max(0, Math.ceil(distance));
	}

	/** Reject new work after disposal; an open application pool does not reopen this view. */
	#assert(): void {
		if (this.#closed) throw new ExecutionError('store_closed');
	}
	/**
	 * Run an adapter operation on one connection with finite SQL and lock waits.
	 * The transaction timeout also covers time spent awaiting application code.
	 * These limits belong to this transaction and do not change the borrowed pool defaults.
	 * They start after connection admission and require a responsive server. The
	 * application owns pool queue limits and transport failure detection.
	 */
	#transaction<Value>(callback: (tx: Tx) => Promise<Value>): Promise<Value> {
		this.#assert();
		return begin(this.#database as Database, async (tx: Tx) => {
			// Locks and transactions are bounded even if a caller waits inside its callback.
			await exec(tx, shared.limits());
			return await callback(tx);
		});
	}
	/** Accept only a live transaction opened by begin() on this exact borrowed pool. */
	#native(input: unknown): Tx {
		if ((typeof input !== 'function' && typeof input !== 'object') || input === null) {
			throw new ExecutionError('transaction_binding');
		}
		const entry = transactions.get(input);
		if (!entry?.active || entry.database !== this.#database) throw new ExecutionError('transaction_binding');
		return input as Tx;
	}
	/** Reject malformed references and references owned by another namespace. */
	#reference(ref: ReferenceType): void {
		this.#assert();
		if (ReferenceSchema.parse(ref).namespace !== this.namespace) throw new ExecutionError('reference_conflict');
	}
	/** Require the saved scope and exact definition as well as the namespace and UUID checked by the caller. */
	#matches(run: RunType, ref: ReferenceType): void {
		if (address(referenceOf(this.#scope, run).definition) !== address(ref.definition) || run.scope !== ref.scope) {
			throw new ExecutionError('reference_conflict');
		}
	}
	/**
	 * Read the installed revision and required schema features before declaring this store ready. No
	 * migration runs implicitly.
	 */
	async check(signal?: AbortSignal): Promise<void> {
		this.#assert();
		signal?.throwIfAborted();
		// Refuse a partially installed or incompatible schema before accepting worker readiness: the revision must match
		// and every column this revision defines must exist with its type.
		const tx = on(this.#database);
		const stored = await sql.one(tx, tables.stored, { signal }).catch((error) => {
			signal?.throwIfAborted();
			if ((error as { code?: unknown }).code === '42P01') return undefined;
			throw error;
		});
		const found = new Set(
			(await sql.rows(tx, tables.installed, { signal })).map((item) => `${item.table}.${item.column} ${item.type}`),
		);
		signal?.throwIfAborted();
		if (stored?.version !== tables.revision || [...tables.expected].some((item) => !found.has(item))) {
			throw new ExecutionError('schema_version');
		}
	}
	/** Admit a root request or a guarded successor, optionally in the caller's own transaction. */
	async accept(input: AdmissionType, native?: unknown): Promise<ReferenceType> {
		this.#assert();
		const work = async (tx: Tx) => {
			const parent = input.claim === undefined ? undefined : (await this.#guard(tx, input.claim)).run;
			if (
				parent && (parent.scope !== input.scope || await fingerprint(parent.policy) !== await fingerprint(input.policy))
			) throw new ExecutionError('successor_policy');
			return await acceptQueued(this.#scope, tx, input, parent, 'successor');
		};
		return native === undefined ? await this.#transaction(work) : await work(this.#native(native));
	}
	/**
	 * Read a saved run and bounded progress observations after checking its exact reference. Intended
	 * success can precede required finalization.
	 */
	async get(ref: ReferenceType, options: { readonly children?: boolean } = {}): Promise<SnapshotType> {
		this.#reference(ref);
		const run = await readRun(this.#scope, this.#database, ref.id);
		this.#matches(run, ref);
		const reports = await rows(this.#database, history.reports(this.namespace, run, options.children ?? false));
		return Object.freeze({
			ref: referenceOf(this.#scope, run),
			state: run.state,
			control: run.control,
			...(run.continued_to === null ? {} : { continuedTo: referenceOf(this.#scope, { ...run, id: run.continued_to }) }),
			progressTruncated: reports.length > 1000,
			progress: reports.slice(0, 1000).map((row) => {
				const occurrence = decode(row.occurrence as ReturnType<typeof encode>) as EffectEncoded;
				return {
					job: row.job,
					attempt: row.attempt,
					revision: row.revision,
					effect: occurrence,
					progress: occurrence.value,
					operation: row.path,
					run: ReferenceSchema.parse({
						id: row.run,
						namespace: this.namespace,
						scope: row.scope,
						definition: { kind: row.kind, id: row.definition, version: row.version },
					}),
				};
			}),
			epoch: run.epoch,
			...(run.outcome === null ? {} : { exit: run.outcome }),
			...(run.reason === null ? {} : { reason: run.reason }),
		});
	}
	/** Persist a bounded latest report under the same attempt check used for business writes. */
	async report(claim: Claim, effect: EffectEncoded, sequence: number): Promise<void> {
		if (!Number.isSafeInteger(sequence) || sequence < 1) throw new ExecutionError('progress_sequence');
		await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, claim);
			const occurrence = decode(encode(effect, run.policy.limits.resultBytes)) as EffectEncoded;
			const old = await one(tx, history.report(this.namespace, run.id, claim.jobId, occurrence.id));
			if (old && old.generation === claim.generation && old.sequence >= sequence) return;
			const saved = encode(occurrence, run.policy.limits.resultBytes);
			const bytes = new TextEncoder().encode(JSON.stringify(saved)).byteLength + occurrence.id.length * 3 + 128;
			await checkBudget(this.#scope, tx, run, bytes - (old?.bytes ?? 0));
			await exec(
				tx,
				history.saveReport({
					namespace: this.namespace,
					run: run.id,
					job: claim.jobId,
					effect: occurrence.id,
					generation: claim.generation,
					sequence,
					attempt: claim.sequence,
					revision: crypto.randomUUID(),
					occurrence: saved,
					bytes,
				}),
			);
		});
	}
	/** Retain early delivery. The run lock serializes delivery, wait installation, timeout, and cancellation. */
	async send(ref: ReferenceType, event: string, key: string, value: ReturnType<typeof encode>): Promise<void> {
		this.#reference(ref);
		if (!event.trim() || event.length > 256 || !key.trim() || key.length > 512) throw new ExecutionError('event_key');
		await this.#transaction(async (tx) => {
			const run = await readRun(this.#scope, tx, ref.id, true);
			this.#matches(run, ref);
			if (run.kind !== 'workflow') throw new ExecutionError('event_binding');
			const checked = encode(decode(value), run.policy.limits.inputBytes);
			const hash = await fingerprint(checked);
			const old = await one(tx, history.event(this.namespace, run.id, event, key));
			if (old) {
				if (old.fingerprint !== hash) throw new ExecutionError('event_conflict');
				return;
			}
			if (
				run.outcome !== null || run.continuation !== null || run.state === 'blocked' || terminal.includes(run.state)
			) throw new ExecutionError('event_closed');
			const wait = await one(tx, history.waiting(this.namespace, run.id, event, key));
			if (wait && (wait.outcome !== null || wait.expired)) throw new ExecutionError('event_closed');
			const bytes = new TextEncoder().encode(JSON.stringify(checked)).byteLength + event.length * 3 + key.length * 3 +
				128;
			await checkBudget(this.#scope, tx, run, bytes);
			await exec(
				tx,
				history.deliver({
					namespace: this.namespace,
					run: run.id,
					event,
					key,
					value: checked,
					fingerprint: hash,
					bytes,
				}),
			);
			if (wait) {
				const outcome: OutcomeType = {
					type: 'success',
					value: encode({ type: 'received', value: decode(checked) }, run.policy.limits.resultBytes),
				};
				if (await recordOutcome(this.#scope, tx, run, wait.path, outcome)) {
					await exec(tx, runs.wake(this.namespace, run.id));
				}
			}
		});
	}

	/**

	 * Publish one executor lifetime with its definitions and limits. Replacement gets a new generation

	 * so old claims cannot act as the new host.

	 */
	async register(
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
		const hashes = registration?.policyHashes === undefined ? null : [...new Set(registration.policyHashes)];
		const lineage = placement.path(registration?.compute);
		for (const node of lineage) {
			if (node.capacity !== undefined && node.capacity > MaximumUnits) {
				throw new RangeError(`This store supports a compute capacity of at most ${MaximumUnits}.`);
			}
		}
		const supplied = registration?.affinity ?? {};
		record.assert(supplied, 'host affinity');
		const affinity = Object.freeze({ ...supplied });
		for (const value of Object.values(affinity)) {
			if (
				!['string', 'boolean', 'number'].includes(typeof value) ||
				(typeof value === 'number' && !Number.isFinite(value))
			) throw new TypeError('Invalid host affinity.');
		}
		return await this.#transaction(async (tx) => {
			// New registrations cannot cross the version check and an actual schema upgrade.
			await exec(tx, tables.registrationLock);
			if ((await one(tx, tables.stored))?.version !== tables.revision) {
				throw new ExecutionError('schema_version');
			}
			await lockPlacement(this.#scope, tx, lineage);
			for (const node of lineage) {
				const saved = await one(tx, hosts.node(this.namespace, node.id));
				if (
					saved &&
					(saved.generation > node.generation ||
						(saved.generation === node.generation && await fingerprint(saved.value) !== await fingerprint(node)))
				) {
					throw new ExecutionError('compute_conflict');
				}
				await exec(tx, hosts.saveNode(this.namespace, { id: node.id, generation: node.generation, value: node }));
				// saveNode waited for every claim that holds a share lock on this node, so its units are not in use here.
				await syncUnits(this.#scope, tx, node, saved !== undefined && saved.generation !== node.generation);
			}
			const registered = await one(
				tx,
				hosts.register({
					namespace: this.namespace,
					id,
					definitions: [...definitions],
					policyHashes: hashes,
					engine,
					activations: capacity.activations,
					activities: capacity.activities,
					lease: leaseMs,
					compute: [...lineage],
					affinity,
				}),
			);
			return Object.freeze({ id, generation: registered!.generation });
		});
	}
	/**
	 * Extend a live host registration, using the database clock.
	 * The generation check rejects a replaced host. Expiry cannot be undone by renewal.
	 * Renew this registration before renewing the attempts that depend on it.
	 */
	async renewHost(host: HostType, leaseMs: number): Promise<void> {
		await this.#transaction(async (tx) => {
			await lockHost(this.#scope, tx, host, 'update');
			await exec(tx, hosts.renew(this.namespace, host, leaseMs));
		});
	}
	/** Stop admission for this generation only; an older host cannot drain its replacement. */
	async leave(host: HostType): Promise<void> {
		await exec(this.#database, hosts.drain(this.namespace, host));
	}
	/**
	 * Create and retain an object-identity permission token; copying its public fields cannot authorize
	 * adapter writes.
	 */
	#claim(run: RunType, jobId: string, generation: number, sequence: number, host: HostType): Claim {
		const claim = Object.freeze({
			runId: run.id,
			jobId,
			epoch: run.epoch,
			generation,
			sequence,
			hostId: host.id,
			hostGeneration: host.generation,
		});
		this.#claims.add(claim);
		return claim;
	}
	/**
	 * Claim a ready workflow turn only when the current host has activation capacity. The transaction
	 * records permission before the worker rebuilds code.
	 */
	async activate(host: HostType, definitions: readonly IdentityType[]): Promise<ActivationType | undefined> {
		return await this.#transaction(async (tx) => {
			await lockHost(this.#scope, tx, host);
			await checkCapacity(this.#scope, tx, host);
			const capacity = (await one(tx, runs.activations(this.namespace, host.id)))!;
			if (capacity.active >= capacity.limit) return;
			// The next run in fair order across scopes, not the oldest run of the namespace.
			const found = await nextRun(tx, this.namespace, [...definitions], policyHashes(capacity.policyHashes));
			if (!found) return;
			const run = RunSchema.parse(found);
			if (!definitions.some((entry) => address(entry) === address(referenceOf(this.#scope, run).definition))) {
				await exec(tx, runs.block(this.namespace, run.id, 'missing_version'));
				return;
			}
			const generation = run.generation + 1;
			await exec(
				tx,
				runs.advance(this.namespace, run.id, {
					generation,
					host: host.id,
					hostGeneration: host.generation,
					lease: run.policy.claims.leaseMs,
				}),
			);
			return {
				claim: this.#claim(run, run.id, generation, 0, host),
				ref: referenceOf(this.#scope, run),
				trace: run.trace,
				...(run.location === undefined ? {} : { location: run.location }),
				input: encode(decode(run.input as ReturnType<typeof encode>), run.policy.limits.inputBytes),
				policy: run.policy,
			};
		});
	}
	/**
	 * Reserve one eligible activity and all required ancestor capacity in one transaction. Competing hosts
	 * must not each admit against the same free slot. This is `takeBatch()` with a limit of one.
	 */
	async take(host: HostType, definitions: readonly IdentityType[], finalizer?: boolean): Promise<JobType | undefined> {
		return (await this.takeBatch(host, definitions, { limit: 1, ...(finalizer === undefined ? {} : { finalizer }) }))[
			0
		];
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
	async takeBatch(
		host: HostType,
		definitions: readonly IdentityType[],
		options: { readonly limit: number; readonly finalizer?: boolean; readonly wait?: boolean },
	): Promise<readonly JobType[]> {
		if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 64) {
			throw new RangeError('A claim batch takes 1 to 64 jobs.');
		}
		const finalizer = options.finalizer;
		return await this.#transaction(async (tx) => {
			const taken: JobType[] = [];
			await lockHost(this.#scope, tx, host);
			await checkCapacity(this.#scope, tx, host);
			const registered = (await one(tx, jobs.slots(this.namespace, host.id)))!;
			let room = Math.min(options.limit, registered.limit - registered.active);
			if (room <= 0) return taken;
			const lineage = registered.compute as placement.BoundaryType[];
			const hashes = policyHashes(registered.policyHashes);
			const filter = {
				...(hashes === undefined ? {} : { policyHashes: hashes }),
				wait: options.wait ?? true,
				definitions: [...definitions],
				lineage,
				affinity: registered.affinity,
				...(finalizer === undefined ? {} : { finalizer }),
			};
			// Leaves with ready work in this host's lanes, and the tree above them. Capacity is locked only for as many
			// jobs as the leaves hold, so an idle namespace locks nothing.
			const found = await frontier(tx, this.namespace, definitions.map(lane), finalizer, room, hashes);
			if (found === undefined) return taken;
			room = Math.min(room, found.tree.root.ready);
			if (room <= 0) return taken;
			const units = await lockUnits(this.#scope, tx, lineage, room, options.wait === false);
			for (const held of units.values()) room = Math.min(room, held.length);
			if (room <= 0) return taken;
			const picks = { count: this.#picks };
			taken.push(
				...await fairBatch({
					store: this.#scope,
					units,
					tx,
					lanes: definitions.map(lane),
					filter,
					room,
					sweep: this.#fairness,
					picks,
					take: (candidate) => this.#takeOne(tx, host, candidate),
				}, found),
			);
			this.#picks = picks.count;
			return taken;
		});
	}
	/**
	 * Take one candidate under its run lock: claim the job, start its attempt and hold its session borrow. Returns
	 * `undefined` when another claim holds the run, the run cannot work now, or the job's session has no free borrow.
	 */
	async #takeOne(tx: Tx, host: HostType, candidate: CandidateType): Promise<JobType | undefined> {
		const locked = await one(tx, runs.run(this.namespace, candidate.run).for({ skipLocked: true }));
		if (!locked) return;
		const run = RunSchema.parse(locked);
		const job = await one(tx, jobs.due(this.namespace, candidate.id));
		if (
			!job || !['waiting', 'ready', 'advancing', 'settling'].includes(run.state) ||
			(run.control.paused && !job.finalizer)
		) return;
		const location = job.location == null ? undefined : placement.StoredSelectionSchema.parse(job.location);
		// A session that is busy now passes this job over; its run lock is dropped at commit.
		const borrow = location?.session === undefined ? undefined : await lockBorrow(this.#scope, tx, location.session);
		if (location?.session !== undefined && borrow === undefined) return;
		const originPath = job.path.startsWith('cleanup:') ? job.path.slice(8) : job.path;
		// Direct activity submissions have no scheduling instruction. Their admission belongs to the run.
		const origin = run.kind === 'activity' && job.path === 'root'
			? undefined
			: await one(tx, history.instruction(this.namespace, run.id, originPath));
		const admission = origin?.fingerprint ?? locked.fingerprint;
		const rules = job.rules as AttemptType;
		const generation = job.generation + 1;
		const sequence = job.sequence + 1;
		await exec(
			tx,
			jobs.claim(this.namespace, job.id, {
				generation,
				sequence,
				host: host.id,
				hostGeneration: host.generation,
				lease: run.policy.claims.leaseMs,
				deadline: rules.deadlineMs,
			}),
		);
		await exec(tx, jobs.start(this.namespace, job.id, generation, sequence));
		const claim = this.#claim(run, job.id, generation, sequence, host);
		if (borrow !== undefined) await holdBorrow(this.#scope, tx, location!.session!, borrow, claim);
		return {
			claim,
			ref: referenceOf(this.#scope, run),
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
	/** A committed reservation must precede every external start, including a retry after a lost response. */
	async allocate(claim: Claim, provider: string): Promise<string> {
		if (!provider.trim() || provider.length > 128) {
			throw new RangeError('Expected a provider name of 1 to 128 characters.');
		}
		return await this.#transaction(async (tx) => {
			await this.#guard(tx, claim);
			const saved = await one(tx, allocations.attempt(this.namespace, claim));
			if (saved) {
				if (saved.provider !== provider || saved.stopped !== null) throw new ExecutionError('allocation_conflict');
				return saved.id;
			}
			const host = await one(tx, hosts.lineage(this.namespace, { id: claim.hostId, generation: claim.hostGeneration }));
			const owners = (host!.compute as placement.BoundaryType[]).filter((node) => node.capacity !== undefined);
			if (!owners.length) throw new ExecutionError('capacity_required');
			const units = await rows(tx, allocations.units(this.namespace, claim));
			if (
				units.length !== owners.length ||
				owners.some((owner) => !units.some((unit) => unit.owner === capacity.node(owner.id)))
			) {
				throw new ExecutionError('capacity_busy');
			}
			const id = crypto.randomUUID();
			await exec(tx, allocations.record(this.namespace, id, provider, claim, owners));
			await exec(tx, allocations.reserve(this.namespace, id, claim));
			return id;
		});
	}

	/** Unconfirmed launches remain visible after a run is pruned or the original worker disappears. */
	async allocations(
		{ after, limit = 100 }: { after?: string; limit?: number } = {},
	): Promise<readonly AllocationType[]> {
		this.#assert();
		if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Expected 1 to 100 allocations.');
		const pending = await rows(this.#database, allocations.pending(this.namespace, limit, after));
		return pending.map((row) => ({ ...row, created: iso(row.created) }));
	}

	/** The controller can finish after the worker loses its claim, even from another store view. */
	async confirmStopped({ id, provider, evidence }: StopType): Promise<void> {
		if (!evidence.trim() || evidence.length > 512) {
			throw new RangeError('Expected a stop receipt of 1 to 512 characters.');
		}
		await this.#transaction(async (tx) => {
			const saved = await one(tx, allocations.receipt(this.namespace, id));
			if (!saved || saved.provider !== provider || (saved.evidence !== null && saved.evidence !== evidence)) {
				throw new ExecutionError('allocation_conflict');
			}
			if (saved.evidence !== null) return;
			await exec(tx, allocations.stop(this.namespace, id, evidence));
			await exec(tx, allocations.release(this.namespace, id));
		});
	}
	/**
	 * Check that this attempt still has permission before any application row can change.
	 * Lock worker registration, run, then job. Cancellation and replacement wait for these locks.
	 * A permitted write may finish while holding them even if its lease time passes before commit.
	 * A later write with the old permission is rejected. Keep application row locks after this check.
	 */
	async #guard(tx: Tx, claim: Claim | undefined, activation = false): Promise<GuardType> {
		// Object identity proves that this view issued the claim; copied fields do not grant permission.
		if (!claim || !this.#claims.has(claim)) throw new ExecutionError('claim_binding');
		await lockHost(this.#scope, tx, { id: claim.hostId, generation: claim.hostGeneration });
		const run = await readRun(this.#scope, tx, claim.runId, true);
		if (run.epoch !== claim.epoch || terminal.includes(run.state) || run.state === 'blocked') {
			throw new ExecutionError('stale_claim');
		}
		// A workflow activation owns the run itself. An activity attempt owns a separate job row.
		if (activation) {
			const valid = await one(
				tx,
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
			tx,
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
	 * Extend a live activation or activity claim after checking its host and run.
	 * An activity keeps its original deadline: renewal extends permission to work,
	 * but does not grant more total time to finish the attempt.
	 */
	async renew(claim: Claim): Promise<void> {
		await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, claim, claim.jobId === claim.runId);
			if (claim.jobId === claim.runId) {
				await exec(tx, runs.extend(this.namespace, run.id, run.policy.claims.leaseMs));
			} else {
				await exec(tx, jobs.extend(this.namespace, claim.jobId, run.policy.claims.leaseMs));
			}
		});
	}
	/**
	 * Return a completed step during replay, or save its requested work and waiting state together.
	 * A job cannot become visible without its instruction. A worker result cannot be lost to a later waiting update.
	 * The shared run lock orders those changes even when different containers advance and complete the work.
	 */
	async instruction(
		activation: ActivationType,
		intent: IntentType,
		options = { park: true },
	): Promise<OutcomeType | undefined> {
		return await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, activation.claim, true);
			return await saveInstruction(this.#scope, tx, run, intent, options);
		});
	}
	/** No completion can fall between the final check and the saved waiting state. */
	async park(activation: ActivationType, pending: readonly string[]): Promise<void> {
		await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, activation.claim, true);
			if (pending.length === 0) throw new ExecutionError('empty_wait');
			const scopes = pending.filter((path) => path.startsWith('@cleanup:')).map((path) => path.slice(9));
			const ordinary = pending.filter((path) => !path.startsWith('@cleanup:'));
			const completed = ordinary.length ? await rows(tx, history.outcomes(this.namespace, run.id, ordinary)) : [];
			if (completed.length !== new Set(ordinary).size) throw new ExecutionError('replay_conflict');
			let cleanupReady = false;
			for (const scope of scopes) {
				if (!await one(tx, cleanups.unfinished(this.namespace, run.id, scope))) cleanupReady = true;
			}
			const woken = cleanupReady || completed.some((step) => step.outcome !== null);
			await exec(tx, runs.rest(this.namespace, run.id, woken ? 'ready' : 'waiting'));
		});
	}
	/** A removed nested step must block replay just like a removed root step. */
	async verify(activation: ActivationType, parent: string, instructions: number): Promise<void> {
		await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, activation.claim, true);
			const nested = (await one(tx, history.count(this.namespace, run.id, parent)))!.count;
			if (nested !== instructions) throw new ExecutionError('replay_conflict');
		});
	}

	/** Winner selection and permission revocation share the parent run lock with activity writes. */
	async choose(activation: ActivationType, path: string, key: string): Promise<string> {
		return await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, activation.claim, true);
			const entry = await one(tx, history.race(this.namespace, run.id, path));
			if (!entry || !Array.isArray(entry.branches) || !entry.branches.includes(key)) {
				throw new ExecutionError('race_binding');
			}
			if (entry.outcome !== null) {
				const saved = OutcomeSchema.parse(entry.outcome);
				if (saved.type !== 'success') throw new ExecutionError('race_binding');
				return decode(saved.value) as string;
			}
			const outcome: OutcomeType = { type: 'cancelled', reason: 'Another race branch finished.' };
			for (const loser of entry.branches as string[]) {
				if (loser === key) continue;
				const prefix = `${path}/${encodeURIComponent(loser)}/`;
				await exec(tx, jobs.revokeAttempts(this.namespace, run.id, { prefix }));
				await exec(tx, jobs.revoke(this.namespace, run.id, { prefix }, outcome));
				const abandoned = await rows(tx, history.abandoned(this.namespace, run.id, prefix));
				for (const step of abandoned) {
					if (!await recordOutcome(this.#scope, tx, run, step.path, outcome)) throw new ExecutionError('history_limit');
				}
			}
			if (
				!await recordOutcome(this.#scope, tx, run, path, {
					type: 'success',
					value: encode(key, run.policy.limits.resultBytes),
				})
			) {
				throw new ExecutionError('history_limit');
			}
			return key;
		});
	}

	/** Save a bounded continuation and finish this segment's cleanup before publishing its successor. */
	async continue(activation: ActivationType, request: ContinuationType, instructions: number): Promise<void> {
		await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, activation.claim, true);
			await continuation.request(on(tx), { namespace: this.namespace, run, request, instructions });
			await settleRun(this.#scope, tx, await readRun(this.#scope, tx, run.id));
		});
	}
	/** Verify the complete root instruction count before freezing the workflow intended exit. */
	async finish(activation: ActivationType, outcome: OutcomeType, instructions: number): Promise<void> {
		await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, activation.claim, true);
			const roots = (await one(tx, history.count(this.namespace, run.id, null)))!.count;
			if (roots !== instructions) throw new ExecutionError('replay_conflict');
			await exitRun(this.#scope, tx, run, OutcomeSchema.parse(outcome));
		});
	}
	/** Close a branch without closing the run. Registrations are durable before this method can start them. */
	async cleanupScope(activation: ActivationType, parent: string): Promise<boolean> {
		return await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, activation.claim, true);
			return await startCleanup(this.#scope, tx, run, parent);
		});
	}
	/** Persist a blocking reason only while this activation still holds the live claim. */
	async block(activation: ActivationType, reason: string): Promise<void> {
		await this.#transaction(async (tx) => {
			await this.#guard(tx, activation.claim, true);
			await exec(tx, runs.block(this.namespace, activation.ref.id, reason, true));
		});
	}
	/** Validate live permission and persist the attempt result plus its next action in the same transaction. */
	async complete(
		job: JobType,
		outcome: OutcomeType,
		disposition: 'transient' | 'permanent' | 'unknown',
	): Promise<void> {
		await this.#transaction(async (tx) => {
			const { run, job: current } = await this.#guard(tx, job.claim);
			await applyOutcome(this.#scope, tx, run, current!, OutcomeSchema.parse(outcome), disposition);
			// Correct the job's fairness charge toward the time it really held its units. This is the last write, so the
			// busy node rows of a band or a large tenant stay locked only until the commit that follows.
			await settle(tx, this.namespace, current!, this.#expected);
		});
	}
	/**
	 * Rebuild progress from saved rows after process loss. A live JS timer or notification is never required.
	 * First expire abandoned attempts, then wake workflow advances, due timers, and child waits.
	 * Retry only activities whose saved rules allow repetition; otherwise retain a blocked result for inspection.
	 */
	async recover(limit: number): Promise<void> {
		if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
			throw new RangeError('Recovery limit must be 1..1000.');
		}
		// Filter inactive owners before the limit so retained history cannot starve live recovery.
		// Recheck each candidate while holding its run and job locks.
		const expired = await rows(this.#database, jobs.lostClaims(this.namespace, limit));
		for (const candidate of expired) {
			await this.#transaction(async (tx) => {
				const run = await readRun(this.#scope, tx, candidate.run, true);
				const job = await one(tx, jobs.lostClaim(this.namespace, candidate.id));
				if (!job || !['ready', 'waiting', 'advancing', 'settling'].includes(run.state)) return;
				const rules = job.rules as AttemptType;
				await applyOutcome(this.#scope, tx, run, job, {
					type: 'fault',
					code: 'abandoned',
					message: 'Attempt lost its execution authority.',
				}, rules.recovery === 'retry' ? 'transient' : 'unknown');
				await exec(tx, jobs.abandon(this.namespace, job.id, job.generation));
				await refund(tx, this.namespace, job.id);
			});
		}
		await this.#transaction(async (tx) => {
			for (const run of await rows(tx, maintenance.expired(this.namespace, limit))) {
				await exec(tx, runs.rest(this.namespace, run.id, 'ready'));
			}
		});
		const waits = await rows(this.#database, history.wakeable(this.namespace, limit));
		for (const wait of waits) {
			await this.#transaction(async (tx) => {
				const run = await readRun(this.#scope, tx, wait.run, true);
				if (!['waiting', 'ready', 'advancing'].includes(run.state)) return;
				const entry = await one(tx, history.pending(this.namespace, run.id, wait.path));
				if (!entry) return;
				let outcome: OutcomeType;
				if (entry.child) {
					const child = await readRun(this.#scope, tx, entry.child);
					if (!terminal.includes(child.state) || !child.outcome) return;
					outcome = child.outcome;
				} else {outcome = {
						type: 'success',
						value: encode(
							entry.type === 'wait-event' ? { type: 'timeout' } : iso(entry.due!),
							run.policy.limits.resultBytes,
						),
					};}
				if (!await recordOutcome(this.#scope, tx, run, entry.path, outcome)) return;
				await exec(tx, runs.wake(this.namespace, run.id));
			});
		}
		// Child cleanup has its own run. Observe it without holding child and parent locks together.
		const finished = await rows(this.#database, cleanups.finished(this.namespace, limit));
		for (const cleanup of finished) {
			await this.#transaction(async (tx) => {
				const run = await readRun(this.#scope, tx, cleanup.run, true);
				if (!['ready', 'waiting', 'advancing', 'settling'].includes(run.state)) return;
				if ((await one(tx, cleanups.state(this.namespace, run.id, cleanup.path)))?.state !== 'running') return;
				const child = await readRun(this.#scope, tx, cleanup.child!);
				if (child.state === 'blocked') {
					// The child owns its repair budget. Leave the parent waiting, with a diagnostic reason.
					if (run.reason !== 'cleanup_child_blocked') {
						await exec(tx, runs.note(this.namespace, run.id, 'cleanup_child_blocked'));
					}
					return;
				}
				// A child can be repaired between discovery and this read; wait for its new terminal result.
				if (!terminal.includes(child.state) || child.outcome === null) return;
				await finishCleanup(this.#scope, tx, run, cleanup.path, cleanup.scope, child.outcome!);
			});
		}
		const children = await rows(this.#database, maintenance.orphans(this.namespace, limit));
		for (const child of children) {
			await this.cancel(referenceOf(this.#scope, RunSchema.parse(child)), 'Parent cancelled.');
		}
	}
	/** Pause future admissions without revoking already granted execution permission. */
	pause(ref: ReferenceType, options: ControlOptionsType): Promise<ControlType> {
		return this.#control(ref, options, true);
	}
	/** Resume future admissions; blocked repair requirements remain unchanged. */
	resume(ref: ReferenceType, options: ControlOptionsType): Promise<ControlType> {
		return this.#control(ref, options, false);
	}
	/**
	 * Compare the inspected revision under the run lock and save operator attribution with an actual
	 * pause/resume change.
	 */
	async #control(ref: ReferenceType, input: ControlOptionsType, paused: boolean): Promise<ControlType> {
		this.#reference(ref);
		const options = ControlOptionsSchema.parse(input);
		return await this.#transaction(async (tx) => {
			const run = await readRun(this.#scope, tx, ref.id, true);
			this.#matches(run, ref);
			if (run.control.revision !== options.revision) throw new ExecutionError('control_conflict');
			if (run.outcome !== null || terminal.includes(run.state)) throw new ExecutionError('control_closed');
			if (run.control.paused === paused) return run.control;
			const revision = run.control.revision + 1;
			await exec(tx, runs.control(this.namespace, run.id, paused, revision));
			await exec(
				tx,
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
	#controls(): controls.ControlHostType {
		return {
			scope: this.#scope,
			transaction: (work) => this.#transaction(work),
			reference: (ref) => this.#reference(ref),
			matches: (run, ref) => this.#matches(run, ref),
			cancel: (ref, by, batch) => this.#cancel(ref, by.reason, { actor: by.actor, batch }),
		};
	}
	/** Set the fairness policy of one scope path, or of the namespace with `''`. See {@link Store.configureScope}. */
	async configureScope(
		scope: string,
		policy: ScopePolicyType,
		audit?: controls.AuditType,
	): Promise<{ revision: number }> {
		this.#assert();
		if (scope !== '') partition.scope(scope);
		return await controls.configureScope(this.#controls(), scope, policy, audit);
	}
	/** Set the limits of one constraint key. See {@link Store.configureConstraint}. */
	async configureConstraint(
		key: string,
		policy: KeyPolicyType,
		audit?: controls.AuditType,
	): Promise<{ revision: number }> {
		this.#assert();
		return await controls.configureConstraint(this.#controls(), key, policy, audit);
	}
	/** Stop new claims on one host by ID. See {@link Store.drainHost}. */
	async drainHost(id: string, audit: controls.AuditType): Promise<{ generation: number }> {
		this.#assert();
		return await controls.drainHost(this.#controls(), id, audit);
	}
	/** Run an ended root run again as a new run. See {@link Store.rerun}. */
	async rerun(ref: ReferenceType, audit: controls.AuditType): Promise<ReferenceType> {
		return await controls.rerun(this.#controls(), ref, audit);
	}
	/** Move one ready job to another band. See {@link Store.promote}. */
	async promote(
		ref: ReferenceType,
		job: string,
		band: 1 | 2 | 3 | 4 | 5,
		audit: controls.AuditType,
	): Promise<{ readonly leaf: string }> {
		return await controls.promote(this.#controls(), ref, job, band, audit);
	}
	/** Cancel the unfinished runs that match a filter. See {@link Store.cancelWhere}. */
	async cancelWhere(
		filter: controls.CancelFilterType,
		options: controls.AuditType & { readonly limit: number; readonly dryRun?: boolean },
	): Promise<controls.CancelResultType> {
		this.#assert();
		return await controls.cancelWhere(this.#controls(), filter, options);
	}
	/** Preserve every member until the whole terminal family has outlived all promised retention windows. */
	async prune(options: { readonly limit: number }): Promise<PruneResult> {
		if (!Number.isSafeInteger(options.limit) || options.limit < 1 || options.limit > 1000) {
			throw new RangeError('Pruning limit must be 1..1000 total rows.');
		}
		return await this.#transaction(async (tx) => {
			// Claim aggregates are not runtime rows of a family, so their expiry does not use the budget.
			await exec(tx, operations.expire(this.namespace, aggregateDays));
			let deleted = 0, removedRuns = 0, families = 0;
			// Bound discovery as well as deletions; a family can resume across many small maintenance calls.
			for (let examined = 0; examined < 32 && deleted < options.limit; examined++) {
				const root = await one(tx, maintenance.family(this.namespace));
				if (!root) break;
				// Delete referencing rows before their jobs and runs.
				for (const table of maintenance.order) {
					if (deleted === options.limit) break;
					deleted +=
						(await rows(tx, maintenance.purge(table, this.namespace, root.id, options.limit - deleted))).length;
				}
				if (deleted === options.limit) break;
				// The root remains discoverable until every other family run has been removed.
				const removed = await rows(tx, maintenance.prune(this.namespace, root.id, options.limit - deleted));
				deleted += removed.length;
				removedRuns += removed.length;
				if (removed.some((row) => row.id === root.id)) families++;
			}
			const remaining = (await one(tx, maintenance.more(this.namespace)))!;
			return { deleted, runs: removedRuns, families, more: remaining.more };
		});
	}
	/**
	 * Record a cancellation request only while the run can still change its intended outcome. Already
	 * settling or continued work reports too_late.
	 */
	async cancel(ref: ReferenceType, reason: string): Promise<'requested' | 'too_late'> {
		return await this.#cancel(ref, reason);
	}

	/** Keep a bulk operator's decision and its effect in one transaction, even if the next run fails. */
	async #cancel(
		ref: ReferenceType,
		reason: string,
		operator?: { readonly actor: string; readonly batch: string },
	): Promise<'requested' | 'too_late'> {
		this.#reference(ref);
		return await this.#transaction(async (tx) => {
			const run = await readRun(this.#scope, tx, ref.id, true);
			this.#matches(run, ref);
			if (
				run.state === 'settling' || terminal.includes(run.state) || run.outcome !== null || run.continuation !== null
			) return 'too_late';
			const outcome: OutcomeType = { type: 'cancelled', reason: reason.slice(0, 2048) };
			if (operator) {
				await exec(
					tx,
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
			await exec(tx, jobs.cancelAttempts(this.namespace, run.id, outcome));
			await exec(tx, jobs.cancel(this.namespace, run.id, outcome));
			await exitRun(this.#scope, tx, run, outcome);
			return 'requested';
		});
	}
	/**
	 * Grant bounded extra attempts at an inspected recovery epoch; preserve pinned history limits and
	 * evidence that needs reconciliation.
	 */
	async repair(
		ref: ReferenceType,
		options: { readonly actor: string; readonly reason: string; readonly epoch: number; readonly attempts: number },
	): Promise<void> {
		this.#reference(ref);
		if (
			!options.actor.trim() || options.actor.length > 256 || !options.reason.trim() || options.reason.length > 2048 ||
			!Number.isSafeInteger(options.attempts) ||
			options.attempts < 1 || options.attempts > 1000
		) throw new ExecutionError('repair_input');
		await this.#transaction(async (tx) => {
			const run = await readRun(this.#scope, tx, ref.id, true);
			this.#matches(run, ref);
			if (run.state !== 'blocked' || run.epoch !== options.epoch) throw new ExecutionError('repair_conflict');
			if (run.reason === 'history_limit' || run.reason === 'continuation_limit') {
				throw new ExecutionError('repair_policy', 'A pinned execution bound cannot be increased by granting attempts.');
			}
			if (await one(tx, cleanups.failedChild(this.namespace, run.id))) {
				throw new ExecutionError(
					'repair_policy',
					'A terminal failed child cleanup needs explicit reconciliation; granting local attempts cannot replace it.',
				);
			}
			const job = (await rows(tx, jobs.repairable(this.namespace, run.id)))[0];
			await exec(
				tx,
				cleanups.decide({
					namespace: this.namespace,
					id: crypto.randomUUID(),
					run: run.id,
					epoch: run.epoch + 1,
					actor: options.actor,
					reason: options.reason,
					action: 'repair',
				}),
			);
			if (job) await exec(tx, jobs.restart(this.namespace, job.id, options.attempts));
			const state = job?.finalizer && (run.outcome !== null || run.continuation !== null)
				? 'settling'
				: job
				? 'waiting'
				: 'ready';
			await exec(tx, runs.repair(this.namespace, run.id, state));
		});
	}
	/** Return the group's references only after its admissions and receipt commit together. */
	async fanout<const D extends readonly DefinitionType[]>(
		claim: Claim | undefined,
		options: FanoutType<D>,
	): Promise<readonly DeliveryType[]> {
		return await fanout(this, this.#scope, claim, options);
	}
	/** Validate current attempt permission before looking up a committed write result for retry reconciliation. */
	async getReceipt<Input, Value>(
		claim: Claim | undefined,
		options: WriteOptions<Input, Value>,
	): Promise<ReceiptType<Value> | undefined> {
		return await this.#transaction(async (tx) => {
			await this.#guard(tx, claim);
			const prior = await readReceipt(this.#scope, tx, claim!, options);
			if (prior !== undefined) this.#instrument.notice('postgres.workflow.receipt.reused', { job_id: claim?.jobId });
			return prior;
		});
	}
	/**
	 * Record the duration and outcome of a guarded write, including rollback on failure.
	 * Telemetry observes the write; the transaction remains the source of its result.
	 */
	async transaction<Input, Value>(
		claim: Claim | undefined,
		options: WriteOptions<Input, Value>,
		callback: (tx: Tx, receipt: Receipt<Value>) => Promise<ReceiptType<Value>>,
	): Promise<ReceiptType<Value>> {
		codec.output(options.result);
		return await this.#instrument.span(
			'postgres.workflow.write',
			{ job_id: claim?.jobId },
			() => this.#write(claim, options, callback),
		);
	}

	/**
	 * Keep the application write and its receipt in one transaction.
	 * First lock and check the claim. Then run the callback and finish every receipt
	 * operation it started. Only a receipt issued here may be returned for commit.
	 * A receipt operation that fails makes the write fail even if the callback caught it.
	 */
	async #write<Input, Value>(
		claim: Claim | undefined,
		options: WriteOptions<Input, Value>,
		callback: (tx: Tx, receipt: Receipt<Value>) => Promise<ReceiptType<Value>>,
	): Promise<ReceiptType<Value>> {
		return await this.#transaction(async (tx) => {
			const { run } = await this.#guard(tx, claim);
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
						const prior = await readReceipt(this.#scope, tx, claim!, write);
						if (prior !== undefined) {
							this.#instrument.notice('postgres.workflow.receipt.reused', { job_id: claim?.jobId });
							receipts.add(prior);
						}
						return prior;
					}),
				save: (input: Value) =>
					admit(async () => {
						const wire = await codec.write(write.result, input);
						const encoded = encode(wire, run.policy.limits.resultBytes);
						const previous = await readReceipt(this.#scope, tx, claim!, write, encoded);
						if (previous !== undefined) {
							receipts.add(previous);
							return previous;
						}
						await exec(
							tx,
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
				result = await callback(tx, receipt);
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
