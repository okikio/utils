/**
 * Statements of operator views and audit outside one run: the per-minute claim aggregates, the scope and key pages, and
 * the `changes` audit.
 *
 * ```text
 * record(rows)            add one batch's claims to each scope prefix's row of this minute
 * expire(days)            delete aggregate rows older than `days`
 * dispatchPage(scope)     minute rows of one scope in a time range
 * scopePage(prefix)       scope policy rows under a prefix, with live ready and claimed counts
 * keyPage()               constraint rows, with live claimed counts
 * change(row)             one audit row of an operator control
 * ```
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { fn, json, types } from '@okikio/sql/postgres';
import type { Temporal } from '@okikio/duration/temporal';
import { changeKinds, changes, constraints, dispatches, jobs, scopes } from '../schema/mod.ts';
import { clock } from './shared.ts';

const d = dispatches.c;
const s = scopes.c;
const k = constraints.c;
const j = jobs.c;
const t = types.timestamptz;

/** The database clock rounded down to its minute. */
const minute = sql.declare('date_trunc', [types.text(), t], t)('minute', clock);

/** Bands a scope can have nodes in. */
const bands = [1, 2, 3, 4, 5] as const;

/** One scope prefix's share of a claim batch. */
export interface DispatchType {
	readonly scope: string;
	readonly dispatched: number;
	readonly cost: number;
	readonly waitSum: number;
	readonly waitMax: number;
}

/** Add one batch's claims to the current minute's row of each scope prefix, in scope order so two batches cannot deadlock. */
export function record(namespace: string, entries: readonly DispatchType[], shard: number) {
	const sorted = [...entries].sort((a, b) => {
		if (a.scope < b.scope) return -1;
		return a.scope > b.scope ? 1 : 0;
	});
	const added = sql.excluded(dispatches).c;
	return sql.insert(
		dispatches,
		sorted.map((entry) => ({
			namespace,
			scope: entry.scope,
			minute,
			shard,
			dispatched: entry.dispatched,
			cost: entry.cost,
			wait_ns_sum: entry.waitSum,
			wait_ns_max: entry.waitMax,
		})),
	).onConflict({
		target: [d.namespace, d.scope, d.minute, d.shard],
		action: 'update',
		set: {
			dispatched: sql.add(d.dispatched, added.dispatched),
			cost: sql.add(d.cost, added.cost),
			wait_ns_sum: sql.add(d.wait_ns_sum, added.wait_ns_sum),
			wait_ns_max: fn.greatest(d.wait_ns_max, added.wait_ns_max),
		},
	});
}

/** Delete the aggregate rows older than `days` days. Rows are per minute and scope prefix, so one call stays small. */
export function expire(namespace: string, days: number) {
	return sql.remove(dispatches).where(d.namespace.eq(namespace), d.minute.lt(sql.later(clock, -days * 86_400_000)))
		.returning({ scope: d.scope });
}

/** Minute totals of one scope from `from` (inclusive) to `to` (exclusive), oldest first, after the cursor minute. */
export function dispatchPage(
	namespace: string,
	scope: string,
	range: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
	after: Temporal.Instant | null,
	limit: number,
) {
	return sql.select({
		minute: d.minute,
		dispatched: sql.coalesce(sql.sum(d.dispatched), 0),
		cost: sql.coalesce(sql.sum(d.cost), 0),
		wait_ns_sum: sql.coalesce(sql.sum(d.wait_ns_sum), 0),
		wait_ns_max: sql.coalesce(sql.max(d.wait_ns_max), 0),
	}).from(dispatches).where(
		d.namespace.eq(namespace),
		d.scope.eq(scope),
		d.minute.gte(sql.value(range.from, t)),
		d.minute.lt(sql.value(range.to, t)),
		...(after === null ? [] : [d.minute.gt(sql.value(after, t))]),
	).groupBy(d.minute).orderBy(d.minute).limit(limit);
}

/** Whether a job's leaf is in the subtree of the scope that `path` names, in any band. `''` is every leaf. */
function under(path: typeof s.path) {
	const each = bands.flatMap((band) => [
		j.leaf.eq(fn.concat(`band:${band}/`, path)),
		fn.startsWith(j.leaf, fn.concat(`band:${band}/`, path, '/')),
	]);
	return each.reduce((either, next) => sql.or(either, next)) as sql.Expr<boolean, typeof jobs.key | typeof scopes.key>;
}

/** Jobs under one scope row in `state`; claimed jobs count only while their lease holds. */
function live(state: 'ready' | 'claimed') {
	return sql.aggregate(
		sql.select({ count: fn.count() }).from(jobs).where(
			j.namespace.eq(s.namespace),
			j.state.eq(state),
			...(state === 'claimed' ? [j.expires.gt(clock)] : []),
			sql.or(s.path.eq(''), under(s.path)),
		),
	);
}

/** Scope policy rows at or under `prefix` (`''` is every scope), in path order after the cursor path. */
export function scopePage(namespace: string, prefix: string, after: string | null, limit: number) {
	return sql.select({
		path: s.path,
		weight: s.weight,
		max_active: s.max_active,
		rate_milli: s.rate_milli,
		burst: s.burst,
		top_band: s.top_band,
		paused: s.paused,
		revision: s.revision,
		next_start: s.tat,
		ready: live('ready'),
		claimed: live('claimed'),
	}).from(scopes).where(
		s.namespace.eq(namespace),
		...(prefix === '' ? [] : [sql.or(s.path.eq(prefix), fn.startsWith(s.path, `${prefix}/`))]),
		...(after === null ? [] : [s.path.gt(after)]),
	).orderBy(s.path).limit(limit);
}

/** Constraint rows in key order after the cursor key, with the live claims that name each key. */
export function keyPage(namespace: string, after: string | null, limit: number) {
	const active = sql.aggregate(
		sql.select({ count: fn.count() }).from(jobs).where(
			j.namespace.eq(k.namespace),
			j.state.eq('claimed'),
			j.expires.gt(clock),
			json.contains(j.constraints, json.array(k.key)),
		),
	);
	return sql.select({
		key: k.key,
		max_active: k.max_active,
		rate_milli: k.rate_milli,
		burst: k.burst,
		paused: k.paused,
		revision: k.revision,
		next_start: k.tat,
		claimed: active,
	}).from(constraints).where(k.namespace.eq(namespace), ...(after === null ? [] : [k.key.gt(after)])).orderBy(k.key)
		.limit(limit);
}

/** One audit row of an operator control that is not tied to one run. */
export function change(row: {
	readonly namespace: string;
	readonly kind: (typeof changeKinds)[number];
	readonly target: string;
	readonly action: string;
	readonly actor: string;
	readonly reason: string;
	readonly detail: unknown;
}) {
	return sql.insert(changes, {
		namespace: row.namespace,
		id: crypto.randomUUID(),
		kind: row.kind,
		target: row.target,
		action: row.action,
		actor: row.actor,
		reason: row.reason,
		detail: sql.value(row.detail, types.jsonb()),
	});
}
