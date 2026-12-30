/**
 * Run statements: reads, admission and every state transition of a run.
 *
 * Each transition names what it means, so the committed SQL shows every change a run can make. Triggers keep
 * `updated_at`, `finished_at` and history for each of them.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { fn, json, types } from '@okikio/sql/postgres';
import { hosts, runs, terminal } from '../schema/mod.ts';
import { guard } from './hosts.ts';
import { after, clock, policyFilter } from './shared.ts';

const r = runs.c;

/**
 * Lock a committed answer against pruning while the request is replayed.
 * Only the namespace and authorized scope of this request may read the result.
 */
export function request(namespace: string, scope: string, key: string) {
	return sql.select({ fingerprint: r.request_hash, value: r.request_result }).from(runs)
		.where(r.namespace.eq(namespace), r.scope.eq(scope), r.key.eq(key), r.request_hash.isNotNull()).for();
}

/** Keep the answer in the same row so pruning one run always uses one deletion. */
export function remember(namespace: string, id: string, fingerprint: string, value: unknown) {
	return sql.update(runs, { request_hash: fingerprint, request_result: value })
		.where(owned(namespace, id), r.request_hash.isNull()).returning({ id: r.id });
}

/** The run with this ID in the namespace. */
function owned(namespace: string, id: string): sql.Expr<boolean, typeof runs.key> {
	return sql.and(r.namespace.eq(namespace), r.id.eq(id));
}

/** The host must pass the locking subquery before the outer row can be
 * locked. A compute path requires the ordinary ancestor-first guard instead.
 * Check lease expiry in a fresh statement after waiting for these locks. */
export function lockLocal(namespace: string, id: string, host: { id: string; generation: number }) {
	return sql.select({ epoch: r.epoch, policyhash: r.policyhash }).from(runs).where(
		owned(namespace, id),
		sql.exists(guard(namespace, host, 'share', true)),
	).for();
}

/** Every column of a run. */
export const row = r;

/** One run, optionally locked for an update. */
export function run(namespace: string, id: string, lock = false) {
	const query = sql.select(r).from(runs).where(owned(namespace, id));
	return lock ? query.for() : query;
}

/** Fetch the private policy and epoch under the same host-before-run locks as a local checkpoint. */
export function lockReplay(namespace: string, id: string, host: { id: string; generation: number }) {
	return run(namespace, id, true).where(sql.exists(guard(namespace, host, 'share', true)));
}

/** The run a command key already admitted, if any. */
export function keyed(
	namespace: string,
	key: { scope: string; kind: 'activity' | 'workflow'; definition: string; key: string },
) {
	return sql.select(r).from(runs).where(
		r.namespace.eq(namespace),
		r.scope.eq(key.scope),
		r.kind.eq(key.kind),
		r.definition.eq(key.definition),
		r.key.eq(key.key),
	);
}

/**
 * Reservations of live families under one policy. A family's root reservation counts once while any member is live,
 * including after the root itself completes.
 */
export function usage(namespace: string, policy: { id: string; version: string }) {
	const member = runs.as('member');
	const reserved = (name: string) => sql.coalesce(fn.sum(json.text(r.reservation, name).cast(types.integer)), 0);
	return sql.select({
		roots: fn.count(),
		successors: reserved('successors'),
		children: reserved('children'),
		finalizers: reserved('finalizers'),
	}).from(runs).where(
		r.namespace.eq(namespace),
		r.id.eq(r.family),
		json.text(r.policy, 'id').eq(policy.id),
		json.text(r.policy, 'version').eq(policy.version),
		// A live root already proves that its family holds capacity. For a finished root, check the
		// family index for one live member instead of collecting and joining every live family.
		sql.or(
			sql.not(r.state.in(terminal)),
			sql.exists(
				sql.select({}).from(member).where(
					member.c.namespace.eq(namespace),
					member.c.family.eq(r.id),
					sql.not(member.c.state.in(terminal)),
				),
			),
		),
	);
}

/** Count one more successor admitted by a parent. */
export function addSuccessor(namespace: string, id: string) {
	return sql.update(runs, { successors: sql.add(r.successors, 1) }).where(owned(namespace, id));
}

/** Count one more child admitted by a parent. */
export function addChild(namespace: string, id: string) {
	return sql.update(runs, { children: sql.add(r.children, 1) }).where(owned(namespace, id));
}

/** Children of one definition version that a parent already admitted. */
export function children(
	namespace: string,
	parent: string,
	definition: { kind: 'activity' | 'workflow'; id: string; version: string },
) {
	return sql.select({ count: fn.count() }).from(runs).where(
		r.namespace.eq(namespace),
		r.parent.eq(parent),
		r.kind.eq(definition.kind),
		r.definition.eq(definition.id),
		r.version.eq(definition.version),
	);
}

/**
 * Save a new run unless its dedupe key `(namespace, scope, kind, definition, key)` is taken. Returns the new ID, or no
 * row when the key exists. A concurrent insert of the same key makes this wait until that transaction ends.
 */
export function admit(input: sql.InsertRow<typeof runs.columns, never>) {
	return sql.insert(runs, input).onConflict({
		target: [r.namespace, r.scope, r.kind, r.definition, r.key],
		action: 'nothing',
	}).returning(r);
}

/** Running activations of one host lifetime, with the host's limit. */
export function activations(namespace: string, host: string) {
	const h = hosts.c;
	const running = sql.aggregate(
		sql.select({ count: fn.count() }).from(runs).where(
			r.namespace.eq(h.namespace),
			r.host.eq(h.id),
			r.host_generation.eq(h.generation),
			r.state.eq('advancing'),
			r.expires.gt(clock),
		),
	);
	return sql.select({ limit: h.activations, active: running, policyHashes: h.policy_hashes }).from(hosts).where(
		h.namespace.eq(namespace),
		h.id.eq(host),
	);
}

/**
 * Conditions of a ready workflow run this host may advance. A run whose exact version no live host serves also
 * matches, so the host can block it as `missing_version` instead of leaving it waiting.
 */
function activatable(namespace: string, definitions: readonly unknown[], policyHashes?: readonly string[]) {
	const served = sql.value(definitions, types.jsonb());
	const d = json.elements(served, 'd');
	const h = hosts.c;
	const offered = (version: boolean) =>
		sql.exists(
			sql.select({}).from(d).where(
				json.text(d.c.value, 'id').eq(r.definition),
				...(version ? [json.text(d.c.value, 'version').eq(r.version)] : []),
			),
		);
	const anyHost = sql.exists(
		sql.select({}).from(hosts).where(
			h.namespace.eq(r.namespace),
			sql.not(h.draining),
			h.expires.gt(clock),
			sql.or(h.policy_hashes.isNull(), json.contains(h.policy_hashes, json.array(r.policyhash))),
			json.contains(
				h.definitions,
				json.array(json.object({ kind: sql.value('workflow', types.text()), id: r.definition, version: r.version })),
			),
		),
	);
	return [
		r.namespace.eq(namespace),
		r.state.eq('ready'),
		r.kind.eq('workflow'),
		sql.not(r.paused),
		...policyFilter(policyHashes),
		offered(false),
		sql.or(offered(true), sql.not(anyHost)),
	] as const;
}

/**
 * The oldest ready workflow run this host may advance, locked and skipped by other hosts. With `at`, only runs of
 * that scope with one of those requested priorities: the leaf a fair activation chose.
 */
export function ready(
	namespace: string,
	definitions: readonly unknown[],
	at?: { readonly scope: string; readonly priorities: readonly number[] },
	policyHashes?: readonly string[],
) {
	return sql.select(r).from(runs).where(
		...activatable(namespace, definitions, policyHashes),
		...(at === undefined ? [] : [r.scope.eq(at.scope), r.priority.in([...at.priorities])]),
	).orderBy(r.created).limit(1).for({ skipLocked: true });
}

/**
 * Scopes with workflow runs this host can activate now, per requested priority, with the oldest creation time (epoch
 * milliseconds) and the count of each. A fair activation turns each into a leaf of the scope tree.
 */
export function readyScopes(namespace: string, definitions: readonly unknown[], policyHashes?: readonly string[]) {
	return sql.select({
		scope: r.scope,
		priority: r.priority,
		head: sql.coalesce(fn.min(fn.epochMilliseconds(r.created)), 0),
		ready: fn.count(),
	}).from(runs).where(...activatable(namespace, definitions, policyHashes)).groupBy(r.scope, r.priority);
}

/** Start an activation: the run is advancing on this host lifetime until the lease ends. */
export function advance(
	namespace: string,
	id: string,
	claim: { generation: number; host: string; hostGeneration: number; lease: number },
) {
	return sql.update(runs, {
		state: 'advancing',
		generation: claim.generation,
		host: claim.host,
		host_generation: claim.hostGeneration,
		expires: after(claim.lease),
	}).where(owned(namespace, id));
}

/** Check that an activation still holds its run. */
export function activation(
	namespace: string,
	id: string,
	claim: { generation: number; host: string; hostGeneration: number },
) {
	return sql.select({ id: r.id }).from(runs).where(
		owned(namespace, id),
		r.state.eq('advancing'),
		r.generation.eq(claim.generation),
		r.host.eq(claim.host),
		r.host_generation.eq(claim.hostGeneration),
		r.expires.gt(clock),
	);
}

/** Extend an activation lease from now. */
export function extend(namespace: string, id: string, lease: number) {
	return sql.update(runs, { expires: after(lease) }).where(owned(namespace, id));
}

/** Stop advancing and wait in `ready` or `waiting`, releasing the activation lease. */
export function rest(namespace: string, id: string, state: 'ready' | 'waiting') {
	return sql.update(runs, { state, expires: null }).where(owned(namespace, id));
}

/**
 * Make the run ready for another activation. An advancing run keeps its state and lease, because its activation will
 * see the new result before it parks. Pass `lease` to also release the lease of a run that is not advancing.
 */
export function wake(namespace: string, id: string, lease = true) {
	const advancing = r.state.eq('advancing');
	return sql.update(runs, {
		state: sql.choose(advancing, r.state, 'ready'),
		...(lease ? { expires: sql.choose(advancing, r.expires, null) } : {}),
	}).where(owned(namespace, id));
}

/** Stop the run until an operator repairs it. Pass `release` to also end an activation lease. */
export function block(namespace: string, id: string, reason: string, release = false) {
	return sql.update(runs, { state: 'blocked', reason, ...(release ? { expires: null } : {}) }).where(
		owned(namespace, id),
	);
}

/** Record a diagnostic reason without changing the state. */
export function note(namespace: string, id: string, reason: string) {
	return sql.update(runs, { reason }).where(owned(namespace, id));
}

/** Freeze the intended outcome while cleanup and finalization run. */
export function settle(namespace: string, id: string, outcome: unknown) {
	return sql.update(runs, { state: 'settling', outcome, expires: null, reason: null }).where(owned(namespace, id));
}

/** End the run in a terminal state. */
export function close(namespace: string, id: string, state: 'completed' | 'failed' | 'cancelled') {
	return sql.update(runs, { state, reason: null }).where(owned(namespace, id));
}

/** Change the pause control and its revision. */
export function control(namespace: string, id: string, paused: boolean, revision: number) {
	return sql.update(runs, { paused, control_revision: revision }).where(owned(namespace, id));
}

/** Start a new recovery epoch after a repair, so claims from the old epoch fail. */
export function repair(namespace: string, id: string, state: 'settling' | 'waiting' | 'ready') {
	return sql.update(runs, {
		epoch: sql.add(r.epoch, 1),
		generation: sql.add(r.generation, 1),
		state,
		reason: null,
		expires: null,
	}).where(owned(namespace, id));
}

/**
 * A batch cannot branch in JavaScript between statements. Record whether the
 * host and run were locked in this transaction, including a negative result.
 * Always overwrite the local setting so a pooled connection cannot lend a
 * previous caller's answer. A missing host must never turn into permission if
 * it registers between this statement and the insert.
 */
export function lockCheckpoint(
	namespace: string,
	id: string,
	host: { id: string; generation: number },
	epoch: number,
	policyhash: string,
) {
	const locked = lockLocal(namespace, id, host).where(r.epoch.eq(epoch), r.policyhash.eq(policyhash));
	return sql.select({
		locked: sql.choose(
			sql.exists(locked),
			fn.setLocal('utils.checkpoint', 'locked'),
			fn.setLocal('utils.checkpoint', 'missing'),
		),
	});
}
