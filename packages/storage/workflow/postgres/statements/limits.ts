/**
 * Statements of scope and constraint limits: `paused`, `max_active` and a GCRA rate on starts. A limit on a scope applies
 * to its whole subtree in every band, so a child never exceeds its parent. A constraint key, such as `host:example.com`,
 * limits the jobs that name it, whatever their scope.
 *
 * ```text
 * policies(paths)          scope policy rows, with `wait`: how far the rate's next start is ahead of now, in ms
 * lockScope(path)          lock one scope row with SKIP LOCKED before counting or spending it
 * scopeActive(scope)       claimed jobs under the scope, in any band
 * spendScope(path, ms)     record one start on the scope's rate
 * ```
 *
 * The same four exist for constraint keys. A claim locks a limited row with `SKIP LOCKED`, so two claims never wait
 * for each other on it and cannot deadlock; a claim that finds the row locked passes the work over in this batch.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { json, types } from '@okikio/sql/postgres';
import { constraints, jobs, scopes } from '../schema/mod.ts';
import { clock, withinPaths } from './shared.ts';
import type { Temporal } from '@okikio/duration/temporal';

const j = jobs.c;
const s = scopes.c;
const k = constraints.c;

/** The database clock, read in a statement that owns no other table. */
const now = clock as sql.Expr<Temporal.Instant, never>;

/** Bands a scope can have nodes in. */
const bands = [1, 2, 3, 4, 5] as const;

/** How far the next start allowed by a rate is ahead of now, in milliseconds; 0 when the rate is idle. */
function wait<O extends string>(tat: sql.Expr<Temporal.Instant | null, O>) {
	const next = sql.fn.greatest(sql.coalesce(tat, now), now);
	return sql.subtract(sql.fn.epochMilliseconds(next), sql.fn.epochMilliseconds(now)) as sql.Expr<number, never>;
}

/** The record of one start: the rate's theoretical arrival time moves `emission` ms past `max(tat, now)`. */
function spent<O extends string>(tat: sql.Expr<Temporal.Instant | null, O>, emission: number) {
	return sql.later(sql.fn.greatest(sql.coalesce(tat, now), now), emission) as sql.Expr<Temporal.Instant, never>;
}

/** Read policies and current waits for selected paths or a bounded namespace sample. A full sample may omit pauses. */
export function policies(namespace: string, paths: readonly string[] | { limit: number }) {
	const query = sql.select({
		path: s.path,
		weight: s.weight,
		maxActive: s.max_active,
		rateMilli: s.rate_milli,
		burst: s.burst,
		paused: s.paused,
		wait: wait(s.tat),
	}).from(scopes).where(s.namespace.eq(namespace), ...('limit' in paths ? [] : [withinPaths(s.path, paths)]));
	return 'limit' in paths ? query.limit(paths.limit) : query;
}

/** Lock one scope row, or return no row when another claim holds it now. */
export function lockScope(namespace: string, path: string) {
	return sql.select({ path: s.path, wait: wait(s.tat) }).from(scopes).where(
		s.namespace.eq(namespace),
		s.path.eq(path),
	).for({ skipLocked: true });
}

/** Live claimed jobs under `scope`, in any band. */
export function scopeActive(namespace: string, scope: string) {
	// A namespace limit counts all live claims regardless of band or leaf.
	if (scope === '') {
		return sql.select({ count: sql.fn.count() }).from(jobs).where(
			j.namespace.eq(namespace),
			j.state.eq('claimed'),
			j.expires.gt(clock),
		);
	}
	const under = bands.flatMap((band) => [
		j.leaf.eq(`band:${band}/${scope}`),
		sql.fn.startsWith(j.leaf, `band:${band}/${scope}/`),
	]);
	return sql.select({ count: sql.fn.count() }).from(jobs).where(
		j.namespace.eq(namespace),
		j.state.eq('claimed'),
		j.expires.gt(clock),
		under.reduce((either, next) => sql.or(either, next)) as sql.Expr<boolean, typeof jobs.key>,
	);
}

/** Record one start on a scope's rate, `emission` ms apart. */
export function spendScope(namespace: string, path: string, emission: number) {
	return sql.update(scopes, { tat: spent(s.tat, emission) }).where(s.namespace.eq(namespace), s.path.eq(path));
}

/** Constraint rows among `keys`, with the rate's current wait. */
export function keyPolicies(namespace: string, keys: readonly string[]) {
	return sql.select({
		key: k.key,
		maxActive: k.max_active,
		rateMilli: k.rate_milli,
		burst: k.burst,
		paused: k.paused,
		wait: wait(k.tat),
	}).from(constraints).where(k.namespace.eq(namespace), k.key.in([...keys]));
}

/** Lock one constraint row, or return no row when another claim holds it now. */
export function lockKey(namespace: string, key: string) {
	return sql.select({ key: k.key, wait: wait(k.tat) }).from(constraints).where(
		k.namespace.eq(namespace),
		k.key.eq(key),
	).for({ skipLocked: true });
}

/** Live claimed jobs that name constraint `key`. */
export function keyActive(namespace: string, key: string) {
	return sql.select({ count: sql.fn.count() }).from(jobs).where(
		j.namespace.eq(namespace),
		j.state.eq('claimed'),
		j.expires.gt(clock),
		json.contains(j.constraints, sql.value([key], types.jsonb())),
	);
}

/** Record one start on a constraint's rate. */
export function spendKey(namespace: string, key: string, emission: number) {
	return sql.update(constraints, { tat: spent(k.tat, emission) }).where(k.namespace.eq(namespace), k.key.eq(key));
}

/** The policy fields an operator sets on a scope or a key. `null` clears a field. */
export interface LimitsType {
	readonly maxActive: number | null;
	readonly rateMilli: number | null;
	readonly burst: number | null;
	readonly paused: boolean;
}

/** Save the policy of one scope and count the change in `revision`. */
export function configureScope(
	namespace: string,
	path: string,
	policy: LimitsType & { readonly weight: number; readonly topBand: number | null },
) {
	const row = {
		weight: policy.weight,
		max_active: policy.maxActive,
		rate_milli: policy.rateMilli,
		burst: policy.burst,
		top_band: policy.topBand,
		paused: policy.paused,
	};
	return sql.insert(scopes, { namespace, path, ...row }).onConflict({
		target: [s.namespace, s.path],
		action: 'update',
		set: { ...row, revision: sql.add(s.revision, 1) },
	});
}

/** Save the policy of one constraint key and count the change in `revision`. */
export function configureKey(namespace: string, key: string, policy: LimitsType) {
	const row = {
		max_active: policy.maxActive,
		rate_milli: policy.rateMilli,
		burst: policy.burst,
		paused: policy.paused,
	};
	return sql.insert(constraints, { namespace, key, ...row }).onConflict({
		target: [k.namespace, k.key],
		action: 'update',
		set: { ...row, revision: sql.add(k.revision, 1) },
	});
}
