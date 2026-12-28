/**
 * Statements of operator controls: compare-and-set reads of policy rows, the runs a bulk cancel matches, and moving a
 * ready job to another band.
 *
 * ```text
 * scopeRevision(path)      lock one scope row and read its revision; no row means revision 0
 * keyRevision(key)         the same for one constraint key
 * host(id)                 one host's current generation, locked
 * matching(filter)         unfinished runs under a scope prefix, oldest first
 * counted(filter)          how many runs `matching` would return without a limit
 * job(run, job)            one job of a run, locked
 * move(job, leaf)          give a ready job a new leaf; the claim reads it at once
 * ```
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { fn } from '@okikio/sql/postgres';
import type { Temporal } from '@okikio/duration/temporal';
import { constraints, hosts, jobs, runs, scopes } from '../schema/mod.ts';

const s = scopes.c;
const k = constraints.c;
const h = hosts.c;
const r = runs.c;
const j = jobs.c;

/** Run states a bulk cancel may select. Terminal and settling runs cannot be cancelled. */
export const cancellable = ['ready', 'advancing', 'waiting', 'blocked'] as const;

/** Which runs a bulk cancel selects. */
export interface FilterType {
	/** A scope prefix: the scope itself and every scope under it. `''` is every scope. */
	readonly scope: string;
	readonly states: readonly (typeof cancellable)[number][];
	readonly definition?: { readonly kind: 'activity' | 'workflow'; readonly id: string; readonly version: string };
	/** Only runs accepted before this time. */
	readonly before?: Temporal.Instant;
}

/** Lock one scope row and read its revision. */
export function scopeRevision(namespace: string, path: string) {
	return sql.select({ revision: s.revision }).from(scopes).where(s.namespace.eq(namespace), s.path.eq(path)).for({});
}

/** Lock one constraint row and read its revision. */
export function keyRevision(namespace: string, key: string) {
	return sql.select({ revision: k.revision }).from(constraints).where(k.namespace.eq(namespace), k.key.eq(key)).for(
		{},
	);
}

/** One host's current generation, locked against a concurrent registration. */
export function host(namespace: string, id: string) {
	return sql.select({ generation: h.generation, draining: h.draining }).from(hosts).where(
		h.namespace.eq(namespace),
		h.id.eq(id),
	).for({});
}

function filtered(namespace: string, filter: FilterType) {
	return [
		r.namespace.eq(namespace),
		r.state.in([...filter.states]),
		r.outcome.isNull(),
		r.continuation.isNull(),
		...(filter.scope === '' ? [] : [sql.or(r.scope.eq(filter.scope), fn.startsWith(r.scope, `${filter.scope}/`))]),
		...(filter.definition === undefined ? [] : [
			r.kind.eq(filter.definition.kind),
			r.definition.eq(filter.definition.id),
			r.version.eq(filter.definition.version),
		]),
		...(filter.before === undefined ? [] : [r.created.lt(sql.value(filter.before, runs.columns.created.type))]),
	] as const;
}

/** Unfinished runs that match `filter`, oldest first, at most `limit`. */
export function matching(namespace: string, filter: FilterType, limit: number) {
	return sql.select({ id: r.id, scope: r.scope, kind: r.kind, definition: r.definition, version: r.version }).from(
		runs,
	).where(...filtered(namespace, filter)).orderBy(r.created, r.id).limit(limit);
}

/** How many runs match `filter`. */
export function counted(namespace: string, filter: FilterType) {
	return sql.select({ count: fn.count() }).from(runs).where(...filtered(namespace, filter));
}

/** One job of a run, locked, with the fields a band move needs. */
export function job(namespace: string, run: string, id: string) {
	return sql.select({ state: j.state, leaf: j.leaf }).from(jobs).where(
		j.namespace.eq(namespace),
		j.run.eq(run),
		j.id.eq(id),
	).for({});
}

/** Give a ready job a new leaf. */
export function move(namespace: string, id: string, leaf: string) {
	return sql.update(jobs, { leaf }).where(j.namespace.eq(namespace), j.id.eq(id), j.state.eq('ready'));
}
