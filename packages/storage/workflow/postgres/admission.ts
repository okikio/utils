/** Shared reads and writes of the PostgreSQL workflow store: run rows, queue admission, jobs, host locks and receipts. @module */
import * as telemetry from '@okikio/telemetry/instrument';
import * as codec from '@okikio/schema/codec';
import { ExecutionError, partition, placement } from '@okikio/workflow';
import type { EngineAffinityType } from '@okikio/workflow';
import {
	address,
	decode,
	encode,
	fingerprint,
	identity,
	PolicySchema,
	ReferenceSchema,
} from '@okikio/workflow/execution';
import type { AdmissionType, AttemptType, Claim, HostType, IdentityType, ReferenceType } from '@okikio/workflow';
import { allocations, capacity, cleanups, hosts, jobs, runs, shared } from './statements/mod.ts';
import { type ReceiptType, type WriteOptions } from './store.ts';
import { exec, type Native, one, reserve, rows, RunSchema, type RunType, transactions, type Tx } from './queries.ts';
import { place, type PlaceOptionsType } from './fairness.ts';

/** What the shared store functions need from one store view: its namespace and its instrument. */
export interface StoreScopeType {
	/** The namespace that owns every row this view reads or writes. */
	readonly namespace: string;
	/** Report spans and events for this view. */
	readonly instrument: telemetry.Instrument;
}

/** Build a public reference from saved identity, without exposing the mutable run row. */
export function referenceOf(
	store: StoreScopeType,
	run: Pick<RunType, 'id' | 'scope' | 'kind' | 'definition' | 'version'>,
): ReferenceType {
	return ReferenceSchema.parse({
		id: run.id,
		namespace: store.namespace,
		scope: run.scope,
		definition: { kind: run.kind, id: run.definition, version: run.version },
	});
}

/**
 * Read and validate one namespace-owned row; mutating callers request its update lock before
 * dependent writes.
 */
export async function readRun(store: StoreScopeType, transaction: Native, id: string, lock = false): Promise<RunType> {
	const found = await one(transaction, runs.run(store.namespace, id, lock));
	if (!found) throw new ExecutionError('not_found');
	return RunSchema.parse(found);
}

/**
 * Check queue limits and command keys. The unique dedupe index decides duplicates: the run is inserted with
 * `ON CONFLICT DO NOTHING`, and a submission that loses returns the saved run. A root run first takes a lock on its
 * policy, so concurrent roots count pending-root limits one at a time. Children and successors are counted on their
 * parent row, which the caller locks. Limits are checked after the insert, so a refused submission rolls it back.
 *
 * A transaction that admits several runs takes the policy locks and key waits in call order; two such transactions
 * that admit the same keys in opposite orders can deadlock, and PostgreSQL then rolls one back with SQLSTATE 40P01.
 */
export async function acceptQueued(
	store: StoreScopeType,
	transaction: Tx,
	input: AdmissionType,
	parent?: RunType,
	relation?: 'child' | 'successor',
	cancellation?: string,
): Promise<ReferenceType> {
	const policy = PolicySchema.parse(input.policy);
	const contract = identity(input.definition);
	const rules = contract.kind === 'activity'
		? policy.activities.find((entry) => address(entry.definition) === address(contract))
		: policy.workflows.find((entry) => address(entry.definition) === address(contract));
	if (!rules) throw new ExecutionError('definition_policy');
	// The store checks the scope path with the same parser as the client, so both accept and reject the same values.
	const scope = partition.scope(input.scope);
	const priority = input.priority === undefined
		? parent?.priority ?? partition.DefaultBand
		: partition.priority(input.priority);
	const unconstrained = input.location === undefined && parent?.location === undefined;
	const location = unconstrained ? undefined : placement.intersect(parent?.location, input.location);
	const digest = await fingerprint(
		location === undefined ? decode(input.input) : { input: decode(input.input), location },
	);
	const policyhash = await fingerprint(policy);
	const keyed = { scope, kind: contract.kind, definition: contract.id, key: input.key };
	let found = await one(transaction, runs.keyed(store.namespace, keyed));
	const id = crypto.randomUUID();
	if (!found && !parent) {
		await exec(
			transaction,
			shared.named(JSON.stringify([store.namespace, policy.id, policy.version]), shared.keys.usage),
		);
	}
	const reservation = reserve(policy, contract);
	const inserted = found ? undefined : await one(
		transaction,
		runs.admit({
			namespace: store.namespace,
			id,
			scope,
			key: input.key,
			kind: contract.kind,
			definition: contract.id,
			version: contract.version,
			input: input.input,
			fingerprint: digest,
			policy,
			policyhash,
			state: contract.kind === 'workflow' ? 'ready' : 'waiting',
			family: parent?.family ?? id,
			parent: parent?.id ?? null,
			cancellation: cancellation ?? 'independent',
			reservation,
			trace: telemetry.saved(input.trace) ?? store.instrument.capture() ?? parent?.trace ?? null,
			location: location ?? null,
			priority,
		}),
	);
	// Without an insert, this key was saved before, or by a transaction that committed while this one waited.
	found ??= inserted ? undefined : await one(transaction, runs.keyed(store.namespace, keyed));
	if (found) {
		// This includes a concurrent plain submission that won the unique index while we waited.
		// A job that can already be running cannot depend on application rows we just created.
		if (transactions.get(transaction)?.mode === 'submit') throw new ExecutionError('admission_conflict');
		if (
			found.fingerprint !== digest ||
			await fingerprint(found.location ?? null) !== await fingerprint(location ?? null) ||
			found.version !== contract.version ||
			found.policyhash !== policyhash || (parent !== undefined && found.family !== parent.family)
		) throw new ExecutionError('admission_conflict');
		return referenceOf(store, RunSchema.parse(found));
	}
	if (!parent) {
		// Charge a family's root reservation once while any member is live, including after root completion.
		// The counts include the run just inserted.
		const current = (await one(transaction, runs.usage(store.namespace, policy)))!;
		if (
			current.roots > policy.limits.pendingRoots ||
			current.successors > policy.limits.reservedSuccessors ||
			current.children > policy.limits.pendingChildren ||
			current.finalizers > policy.limits.pendingFinalizers
		) throw new ExecutionError('admission_capacity');
	} else if (relation === 'successor') {
		const allowed = policy.successors.find((entry) =>
			address(entry.from) === address({ kind: parent.kind, id: parent.definition, version: parent.version })
		);
		if (
			!allowed || parent.successors >= allowed.maximum ||
			!allowed.choices.some((entry) => address(entry) === address(contract))
		) throw new ExecutionError('successor_capacity');
		await exec(transaction, runs.addSuccessor(store.namespace, parent.id));
	} else {
		const owner = policy.workflows.find((entry) =>
			entry.definition.id === parent.definition && entry.definition.version === parent.version
		);
		const allowed = owner?.children.find((entry) => address(entry.definition) === address(contract));
		// The count includes the child just inserted.
		const prior = (await one(transaction, runs.children(store.namespace, parent.id, contract)))!.count - 1;
		if (!owner || !allowed || parent.children >= owner.maximumChildren || prior >= allowed.maximum) {
			throw new ExecutionError('child_capacity');
		}
		await exec(transaction, runs.addChild(store.namespace, parent.id));
	}
	// RETURNING includes defaults and changes from BEFORE triggers. The duplicate path returned above.
	if (!inserted) throw new ExecutionError('not_found');
	const saved = RunSchema.parse(inserted);
	if (contract.kind === 'activity') {
		await saveJob(
			store,
			transaction,
			saved,
			'root',
			contract,
			input.input,
			policy.activities.find((entry) => address(entry.definition) === address(contract))!,
			false,
			undefined,
			undefined,
			{ start: true, demand: input.demand, constraints: input.constraints },
		);
	}
	return referenceOf(store, saved);
}

/** All retained event and report data shares the run's explicit history budget. */
export async function checkBudget(
	store: StoreScopeType,
	transaction: Tx,
	run: RunType,
	additional: number,
): Promise<void> {
	const used = (await one(transaction, shared.history(store.namespace, run.id)))!.bytes;
	if (used + additional > run.policy.limits.historyBytes) throw new ExecutionError('history_limit');
}

/**
 * Lock ancestors before the live host generation, then let the caller lock its run and job.
 * Renewal requests an update lock immediately: two shared locks cannot safely upgrade together.
 * Ordinary guarded operations keep a shared lock so independent attempts can run concurrently.
 */
export async function lockHost(
	store: StoreScopeType,
	transaction: Native,
	host: HostType,
	mode: 'share' | 'update' = 'share',
): Promise<void> {
	// An empty compute path needs no ancestor locks. Make that condition part of the
	// lock itself, so hosts with ancestors still follow the root-first order below.
	if (await one(transaction, hosts.guard(store.namespace, host, mode, true))) return;
	const path = await one(transaction, hosts.lineage(store.namespace, host));
	if (!path) throw new ExecutionError('stale_claim');
	// Lock ancestors root first, before the host row, matching registration lock order.
	for (const node of path.compute as placement.BoundaryType[]) {
		const current = await one(transaction, hosts.nodeShare(store.namespace, node.id));
		if (current?.generation !== node.generation) throw new ExecutionError('stale_claim');
	}
	if ((await rows(transaction, hosts.guard(store.namespace, host, mode))).length !== 1) {
		throw new ExecutionError('stale_claim');
	}
}

/**
 * Serialize registration and replacement of each compute node in `lineage`, root first. Two registrations
 * that share no node do not wait for each other. Claims do not take this lock: they hold a share lock on each
 * node row (see lockHost), which a replacing registration's row update waits for.
 */
export async function lockPlacement(
	store: StoreScopeType,
	transaction: Tx,
	lineage: readonly placement.BoundaryType[],
): Promise<void> {
	for (const node of lineage) {
		await exec(transaction, shared.named(JSON.stringify([store.namespace, node.id]), shared.keys.placement));
	}
}

/**
 * The largest compute capacity this store keeps as unit rows. Each unit is one row, and a claim scans held units
 * before it finds free ones, so a node with more concurrent slots than this is refused at registration.
 */
export const MaximumUnits = 65_536;

/** The units one claim locked, by owner, in the order of the host's lineage (root first). */
export type UnitsType = ReadonlyMap<string, readonly number[]>;

/**
 * Lock up to `limit` free units of each compute ancestor that declares a capacity, root first. A node with fewer free
 * units lowers the result for every later node, so no unit is locked that the batch cannot use.
 *
 * Units that another claim holds now are passed over first, so hosts under one node do not wait for each other.
 * When that locks nothing while some units are free, another claim holds them and may leave them free when it
 * commits. With `skip`, this throws `ExecutionError('capacity_busy')` and the worker retries after a short pause.
 * Without it, the claim then waits for the lowest free units. That wait cannot form a cycle: the claim holds no unit
 * of this node yet, and every claim locks nodes root first.
 */
export async function lockUnits(
	store: StoreScopeType,
	transaction: Tx,
	lineage: readonly placement.BoundaryType[],
	limit: number,
	skip: boolean,
): Promise<UnitsType> {
	const units = new Map<string, readonly number[]>();
	for (const node of lineage) {
		if (node.capacity === undefined) continue;
		const owner = capacity.node(node.id);
		const locked = await lockFree(store, transaction, owner, limit, true);
		if (
			locked.length === 0 &&
			(await one(transaction, capacity.available(store.namespace, owner, capacity.slot)))!.count > 0
		) {
			if (skip) throw new ExecutionError('capacity_busy');
			locked.push(...await lockFree(store, transaction, owner, limit, false));
		}
		units.set(owner, locked);
		limit = Math.min(limit, locked.length);
		if (limit === 0) break;
	}
	return units;
}

/**
 * Lock up to `limit` free units of one owner. A unit whose holder committed after a statement's snapshot can still
 * look free under the lock, because PostgreSQL rechecks the job test against that older snapshot. A new statement
 * sees the commit, so each batch is confirmed and the rejected units are replaced by skipping, never waiting, passes.
 */
async function lockFree(
	store: StoreScopeType,
	transaction: Tx,
	owner: string,
	limit: number,
	skip: boolean,
): Promise<number[]> {
	const locked: number[] = [];
	for (let pass = 0; pass < 4 && locked.length < limit; pass++, skip = true) {
		const taken = (await rows(
			transaction,
			capacity.take(store.namespace, owner, capacity.slot, limit - locked.length, skip, locked),
		)).map((row) => row.unit);
		if (taken.length === 0) break;
		const free = (await rows(transaction, capacity.confirm(store.namespace, owner, capacity.slot, taken))).map((row) =>
			row.unit
		);
		locked.push(...free);
		if (free.length === taken.length) break;
	}
	return locked;
}

/**
 * Lock one free borrow of a session for a job, or return `undefined` when every borrow is held now. This never waits:
 * it locks with `SKIP LOCKED`, after the job's run is locked, and a busy session only means this job is passed over in
 * this claim. The units exist already: `saveBorrows` makes them when the job is saved.
 */
export async function lockBorrow(
	store: StoreScopeType,
	transaction: Tx,
	session: placement.BorrowType,
): Promise<number | undefined> {
	const owner = capacity.session(session.id);
	for (let pass = 0, except: number[] = []; pass < 4; pass++) {
		const taken = await one(
			transaction,
			capacity.take(store.namespace, owner, capacity.borrow, 1, true, except, session.borrows),
		);
		if (!taken) return undefined;
		const free = await one(
			transaction,
			capacity.confirm(store.namespace, owner, capacity.borrow, [taken.unit], session.borrows),
		);
		if (free) return free.unit;
		except.push(taken.unit);
	}
	return undefined;
}

/**
 * Make sure a session has a unit row for each of its `borrows`, so a claim only has to lock one. Units are made on
 * demand, so a session needs no registration. Rows above a lower `borrows` stay but no longer admit work.
 */
export async function saveBorrows(
	store: StoreScopeType,
	transaction: Tx,
	session: placement.BorrowType,
): Promise<void> {
	const owner = capacity.session(session.id);
	const present =
		(await one(transaction, capacity.present(store.namespace, owner, capacity.borrow, session.borrows)))!.count;
	if (present < session.borrows) {
		await exec(transaction, capacity.grow(store.namespace, owner, capacity.borrow, 0, session.borrows));
	}
}

/** Hold a locked session borrow for a claimed job. */
export async function holdBorrow(
	store: StoreScopeType,
	transaction: Tx,
	session: placement.BorrowType,
	unit: number,
	claim: Pick<Claim, 'jobId' | 'generation'>,
): Promise<void> {
	await exec(
		transaction,
		capacity.hold(store.namespace, capacity.session(session.id), capacity.borrow, unit, {
			id: claim.jobId,
			generation: claim.generation,
		}),
	);
}

/** Hold the first locked unit of each owner for each claimed job, in claim order. Unused locked units stay free. */
export async function holdUnits(
	store: StoreScopeType,
	transaction: Tx,
	units: UnitsType,
	claims: readonly Pick<Claim, 'jobId' | 'generation'>[],
): Promise<void> {
	for (const [owner, locked] of units) {
		for (const [index, claim] of claims.entries()) {
			await exec(
				transaction,
				capacity.hold(store.namespace, owner, capacity.slot, locked[index]!, {
					id: claim.jobId,
					generation: claim.generation,
				}),
			);
		}
	}
}

/**
 * Resize after locking the node. A replacement can discard old claims, but must leave every reserved
 * unit addressable until its provider confirms stop. Removing a capacity limit also removes its unit rows.
 */
export async function syncUnits(
	store: StoreScopeType,
	transaction: Tx,
	node: placement.BoundaryType,
	replaced: boolean,
): Promise<void> {
	const owner = capacity.node(node.id);
	const total = node.capacity ?? 0;
	if (replaced) {
		if (await one(transaction, allocations.displaced(store.namespace, owner, total))) {
			throw new ExecutionError('allocation_active');
		}
		await exec(transaction, capacity.clear(store.namespace, owner));
	}
	await exec(transaction, capacity.shrink(store.namespace, owner, capacity.slot, total));
	// Insert in chunks, so a large capacity stays under the bind-parameter limit of one statement.
	for (let from = 0; from < total; from += 1024) {
		await exec(transaction, capacity.grow(store.namespace, owner, capacity.slot, from, Math.min(total, from + 1024)));
	}
}

/** Check this worker's free slots one at a time. Release the slot-check lock before running activity code. */
export async function checkCapacity(store: StoreScopeType, transaction: Tx, host: HostType): Promise<void> {
	await exec(transaction, shared.named(JSON.stringify([store.namespace, host.id]), shared.keys.capacity));
}

/**
 * Save the next runnable activity before its requesting transaction commits. No activity code runs here. `fair` places
 * it in the fairness tree; see `fairness.ts`.
 */
export async function saveJob(
	store: StoreScopeType,
	transaction: Tx,
	run: RunType,
	path: string,
	definition: IdentityType,
	input: ReturnType<typeof encode>,
	rules: AttemptType,
	finalizer = false,
	selection?: placement.SelectionType,
	affinity?: EngineAffinityType,
	fair: PlaceOptionsType = {},
): Promise<string> {
	const id = crypto.randomUUID();
	const location = placement.intersect(run.location, selection);
	if (location?.session !== undefined) await saveBorrows(store, transaction, location.session);
	// Session work is class `continue`: the session already holds its borrow, so it never waits behind first jobs.
	const placed = await place(
		store.namespace,
		transaction,
		run,
		definition,
		location?.session === undefined ? fair : { ...fair, start: false },
	);
	await exec(
		transaction,
		jobs.add({
			namespace: store.namespace,
			id,
			run: run.id,
			policyhash: run.policyhash,
			path,
			definition,
			input,
			rules,
			state: 'ready',
			budget: rules.maxAttempts,
			finalizer,
			location: location ?? null,
			affinity: affinity ?? null,
			...placed,
		}),
	);
	return id;
}

/**
 * Read the saved result for this job and write key.
 * A matching key is not enough: the input and contract must also match.
 * When saving again, `expected` checks that the result did not change either.
 * Reject a conflict before returning a value through the application decoder.
 */
export async function readReceipt<Input, Value>(
	store: StoreScopeType,
	transaction: Tx,
	claim: Claim,
	options: WriteOptions<Input, Value>,
	expected?: ReturnType<typeof encode>,
): Promise<ReceiptType<Value> | undefined> {
	if (!options.key.trim() || options.key.length > 512) throw new ExecutionError('receipt_key');
	const digest = await fingerprint(options.input);
	const saved = await one(transaction, cleanups.receipt(store.namespace, claim.jobId, options.key));
	if (!saved) return;
	if (saved.fingerprint !== digest || saved.contract !== (options.contract ?? options.key)) {
		throw new ExecutionError('receipt_conflict');
	}
	const wire = decode(saved.value as ReturnType<typeof encode>);
	// Check the persisted representation and budget before applying its application decoder.
	encode(wire, 16_777_216);
	if (expected !== undefined && await fingerprint(wire) !== await fingerprint(decode(expected))) {
		throw new ExecutionError('receipt_conflict');
	}
	return Object.freeze({ value: await codec.read(options.result, wire) });
}
