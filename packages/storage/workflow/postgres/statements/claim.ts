/**
 * Statements of the fair claim. A claim reads which leaves have ready work, reads the stride state of the tree nodes
 * above them, takes jobs leaf by leaf, then writes the new passes back.
 *
 * ```text
 * ready(lanes)      leaf              head (oldest available)   ready
 *                   band:3/acme/.     1700000000000             9,998
 *                   band:3/zed/.      1700000004000             1
 * states(paths)     path, pass, vtime of nodes with nonzero state
 * weights(scopes)   weight of every scope with a policy row
 * leaf(leaf)        the oldest takeable jobs of one leaf, continue class first
 * charge(...)       all changed passes and virtual times, locked in path order
 * ```
 *
 * Ready and active counts come from `jobs` on every claim, so no stored counter can drift. A job's queue node is its
 * leaf followed by `/.`, so jobs of a scope that also has child scopes compete with those children as one more child.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { fn, json, types } from '@okikio/sql/postgres';
import { attempts, jobs, nodes, scopes } from '../schema/mod.ts';
import { clock, withinPaths } from './shared.ts';

const j = jobs.c;
const n = nodes.c;
const s = scopes.c;

/** Eligibility for this read is fixed at the start of its statement. A take still checks the live clock. */
const cutoff = sql.declare('statement_timestamp', [], types.timestamptz)();

/** The name of the queue node below every leaf. Scope segments can never be `.`, so this name cannot collide. */
export const self = '.';

/** The queue node of a leaf: `band:3/acme` holds its jobs in `band:3/acme/.`. */
export function queue(leaf: string): string {
	return `${leaf}/${self}`;
}

/**
 * Leaves with ready, due jobs in the host's lanes, with the oldest `available` (epoch milliseconds) and the count of
 * each. The policy fingerprint lives on the job. Location, affinity, run state and session filters are
 * applied when a leaf's jobs are taken, so a leaf whose jobs this host cannot run is passed over then.
 */
export function ready(
	namespace: string,
	lanes: readonly string[],
	finalizer?: boolean,
	policyHashes?: readonly string[],
) {
	return sql.select({
		leaf: sql.coalesce(j.leaf, ''),
		head: fn.epochMilliseconds(sql.coalesce(fn.min(j.available), clock)),
		ready: fn.count(),
	}).from(jobs).where(
		j.namespace.eq(namespace),
		j.state.eq('ready'),
		j.available.lte(cutoff),
		j.leaf.isNotNull(),
		j.lane.in([...lanes]),
		...(policyHashes === undefined ? [] : [j.policyhash.in([...policyHashes])]),
		...(finalizer === undefined ? [] : [j.finalizer.eq(finalizer)]),
	).groupBy(j.leaf);
}

/** Read nonzero stride state for selected paths or a bounded namespace sample. A full sample may omit nodes. */
export function states(namespace: string, paths: readonly string[] | { limit: number }) {
	const query = sql.select({ path: n.path, pass: n.pass, vtime: n.vtime }).from(nodes).where(
		n.namespace.eq(namespace),
		sql.or(n.pass.ne(0), n.vtime.ne(0)),
		...('limit' in paths ? [] : [withinPaths(n.path, paths)]),
	);
	return 'limit' in paths ? query.limit(paths.limit) : query;
}

/** The weight of every scope among `paths` that has a policy row. Scopes without a row weigh 1000. */
export function weights(namespace: string, paths: readonly string[]) {
	return sql.select({ path: s.path, weight: s.weight }).from(scopes).where(
		s.namespace.eq(namespace),
		withinPaths(s.path, paths),
	);
}

/**
 * Lock the changed nodes in path order, then apply the batch in one statement. The input order matches
 * activation's string sort, even when the database uses a different collation. Keep that order explicit
 * because an update alone can visit the rows in any order. Add to the current pass under the lock so that
 * overlapping claims and refunds cannot overwrite each other. A correction leaves virtual time alone.
 */
function lockChanges(
	namespace: string,
	changes: readonly { readonly path: string; readonly pass: number; readonly vtime?: number }[],
) {
	const entries = Object.fromEntries(changes.map(({ path, pass, vtime }, index) => [path, { pass, vtime, index }]));
	const input = sql.scalar(sql.select({ changes: sql.value(entries, types.jsonb()) }));
	const change = json.get(input, n.path);
	return sql.cte(
		'locked',
		sql.select({
			path: n.path,
			delta: json.text(change, 'pass').cast(types.long),
			target: json.text(change, 'vtime').cast(types.long),
		}).from(nodes).where(
			n.namespace.eq(namespace),
			withinPaths(n.path, Object.keys(entries)),
		).orderBy(json.text(change, 'index').cast(types.integer)).for(),
		{ materialized: true },
	);
}

/** Add all job charges while preserving the highest virtual time reached by competing claims. */
export function charge(
	namespace: string,
	changes: readonly { readonly path: string; readonly pass: number; readonly vtime?: number }[],
) {
	const locked = lockChanges(namespace, changes);
	return sql.update(nodes, {
		pass: sql.add(n.pass, locked.c.delta),
		vtime: fn.greatest(n.vtime, sql.coalesce(locked.c.target, n.vtime)),
	}).with(locked).from(locked).where(n.namespace.eq(namespace), n.path.eq(locked.c.path));
}

/** Clear the refunded cost so a second recovery pass cannot return it twice. */
export function clearCharge(namespace: string, id: string) {
	return sql.update(jobs, { charged: null }).where(j.namespace.eq(namespace), j.id.eq(id));
}

/** Milliseconds since one attempt of a job started, or `null` when the attempt is not saved. */
export function held(namespace: string, job: string, generation: number) {
	const a = attempts.c;
	return sql.select({ ms: sql.subtract(fn.epochMilliseconds(clock), fn.epochMilliseconds(a.started)) }).from(
		attempts,
	).where(a.namespace.eq(namespace), a.job.eq(job), a.generation.eq(generation));
}

/** The state, leaf and charge of one job, after a settle or a recovery changed it. */
export function status(namespace: string, job: string) {
	return sql.select({ state: j.state, leaf: j.leaf, charged: j.charged }).from(jobs).where(
		j.namespace.eq(namespace),
		j.id.eq(job),
	);
}

/**
 * The activation passes of the given node paths, read as `pass`. Run activations use the same tree as jobs with their
 * own pass column, `apass`, so a tenant's activations and its jobs are shared out separately.
 */
export function activations(namespace: string, paths: readonly string[]) {
	return sql.select({ path: n.path, pass: n.apass, vtime: sql.value(0, types.long) }).from(nodes).where(
		n.namespace.eq(namespace),
		withinPaths(n.path, paths),
	);
}

/** Charge the selected path in lock order. Concurrent hosts add to the current values. */
export function activate(namespace: string, changes: readonly { path: string; pass: number }[]) {
	const locked = lockChanges(namespace, changes);
	return sql.update(nodes, { apass: sql.add(n.apass, locked.c.delta) })
		.with(locked).from(locked).where(n.namespace.eq(namespace), n.path.eq(locked.c.path));
}

/** Every ready scope needs its weight, including scopes with no explicit priority ceiling. */
export function priorities(namespace: string, paths: readonly string[]) {
	return sql.select({ path: s.path, band: s.top_band, weight: s.weight }).from(scopes).where(
		s.namespace.eq(namespace),
		withinPaths(s.path, paths),
	);
}
