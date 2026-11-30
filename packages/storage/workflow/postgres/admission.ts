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
import { cleanups, hosts, jobs, runs, shared } from './statements/mod.ts';
import { type ReceiptType, type WriteOptions } from './store.ts';
import { exec, type Native, one, reserve, rows, RunSchema, type RunType, type Tx } from './queries.ts';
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
export async function readRun(store: StoreScopeType, tx: Native, id: string, lock = false): Promise<RunType> {
	const found = await one(tx, runs.run(store.namespace, id, lock));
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
	tx: Tx,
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
	const location = input.location === undefined && parent?.location === undefined
		? undefined
		: placement.intersect(parent?.location, input.location);
	const digest = await fingerprint(
		location === undefined ? decode(input.input) : { input: decode(input.input), location },
	);
	const policyhash = await fingerprint(policy);
	const keyed = { scope, kind: contract.kind, definition: contract.id, key: input.key };
	let found = await one(tx, runs.keyed(store.namespace, keyed));
	const id = crypto.randomUUID();
	if (!found && !parent) {
		await exec(tx, shared.named(JSON.stringify([store.namespace, policy.id, policy.version]), shared.keys.usage));
	}
	const reservation = reserve(policy, contract);
	const inserted = found ? undefined : await one(
		tx,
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
	found ??= inserted ? undefined : await one(tx, runs.keyed(store.namespace, keyed));
	if (found) {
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
		const current = (await one(tx, runs.usage(store.namespace, policy)))!;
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
		await exec(tx, runs.addSuccessor(store.namespace, parent.id));
	} else {
		const owner = policy.workflows.find((entry) =>
			entry.definition.id === parent.definition && entry.definition.version === parent.version
		);
		const allowed = owner?.children.find((entry) => address(entry.definition) === address(contract));
		// The count includes the child just inserted.
		const prior = (await one(tx, runs.children(store.namespace, parent.id, contract)))!.count - 1;
		if (!owner || !allowed || parent.children >= owner.maximumChildren || prior >= allowed.maximum) {
			throw new ExecutionError('child_capacity');
		}
		await exec(tx, runs.addChild(store.namespace, parent.id));
	}
	const saved = await readRun(store, tx, id);
	if (contract.kind === 'activity') {
		await saveJob(
			store,
			tx,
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
export async function checkBudget(store: StoreScopeType, tx: Tx, run: RunType, additional: number): Promise<void> {
	const used = (await one(tx, shared.history(store.namespace, run.id)))!.bytes;
	if (used + additional > run.policy.limits.historyBytes) throw new ExecutionError('history_limit');
}

/**
 * Lock ancestors before the live host generation, then let the caller lock its run and job.
 * Renewal requests an update lock immediately: two shared locks cannot safely upgrade together.
 * Ordinary guarded operations keep a shared lock so independent attempts can run concurrently.
 */
export async function lockHost(
	store: StoreScopeType,
	tx: Native,
	host: HostType,
	mode: 'share' | 'update' = 'share',
): Promise<void> {
	const path = await one(tx, hosts.lineage(store.namespace, host));
	if (!path) throw new ExecutionError('stale_claim');
	// Lock ancestors root first, before the host row, matching registration lock order.
	for (const node of path.compute as placement.BoundaryType[]) {
		const current = await one(tx, hosts.nodeShare(store.namespace, node.id));
		if (current?.generation !== node.generation) throw new ExecutionError('stale_claim');
	}
	if ((await rows(tx, hosts.guard(store.namespace, host, mode))).length !== 1) throw new ExecutionError('stale_claim');
}

/**
 * Serialize registration and replacement of each compute node in `lineage`, root first. Two registrations
 * that share no node do not wait for each other. Claims do not take this lock: they hold a share lock on each
 * node row (see lockHost), which a replacing registration's row update waits for.
 */
export async function lockPlacement(
	store: StoreScopeType,
	tx: Tx,
	lineage: readonly placement.BoundaryType[],
): Promise<void> {
	for (const node of lineage) {
		await exec(tx, shared.named(JSON.stringify([store.namespace, node.id]), shared.keys.placement));
	}
}

/**
 * Serialize the shared capacity check of each compute node that declares a capacity, root first. Hosts under
 * different nodes, or under nodes with no capacity, do not wait for each other. Take this after checkCapacity.
 *
 * With `wait: false`, a node whose check another claim holds now throws `ExecutionError('capacity_busy')` instead
 * of queueing. A worker then retries after a short pause, so many hosts under one node do not pile up behind
 * each other's batches until the lock timeout.
 */
export async function lockNodes(
	store: StoreScopeType,
	tx: Tx,
	lineage: readonly placement.BoundaryType[],
	wait = true,
): Promise<void> {
	for (const node of lineage) {
		if (node.capacity === undefined) continue;
		const name = JSON.stringify([store.namespace, node.id]);
		if (wait) await exec(tx, shared.named(name, shared.keys.node));
		else if (!(await one(tx, shared.tryNamed(name, shared.keys.node)))!.locked) {
			throw new ExecutionError('capacity_busy');
		}
	}
}

/** Check this worker's free slots one at a time. Release the slot-check lock before running activity code. */
export async function checkCapacity(store: StoreScopeType, tx: Tx, host: HostType): Promise<void> {
	await exec(tx, shared.named(JSON.stringify([store.namespace, host.id]), shared.keys.capacity));
}

/**
 * Save the next runnable activity before its requesting transaction commits. No activity code runs here. `fair` places
 * it in the fairness tree; see `fairness.ts`.
 */
export async function saveJob(
	store: StoreScopeType,
	tx: Tx,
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
	const placed = await place(store.namespace, tx, run, definition, fair);
	await exec(
		tx,
		jobs.add({
			namespace: store.namespace,
			id,
			run: run.id,
			path,
			definition,
			input,
			rules,
			state: 'ready',
			budget: rules.maxAttempts,
			finalizer,
			location: placement.intersect(run.location, selection) ?? null,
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
	tx: Tx,
	claim: Claim,
	options: WriteOptions<Input, Value>,
	expected?: ReturnType<typeof encode>,
): Promise<ReceiptType<Value> | undefined> {
	if (!options.key.trim() || options.key.length > 512) throw new ExecutionError('receipt_key');
	const digest = await fingerprint(options.input);
	const saved = await one(tx, cleanups.receipt(store.namespace, claim.jobId, options.key));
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
