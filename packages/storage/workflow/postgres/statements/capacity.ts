/**
 * Capacity statements. An owner, today a compute node, has one row per unit of a dimension, today `slot`. A claim
 * holds a unit by writing its job and claim generation into the row; the unit is free again once that job is not
 * claimed with that generation by a live host lifetime. Nothing else has to release it.
 *
 * Lock order: a claim locks its compute ancestors' units root first, after the host row and before any run or job.
 * Registration replaces a node's units only after it holds the node's row for update, which waits for every claim
 * that holds a share lock on that row (see `hosts.nodeShare`).
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { capacity, hosts, jobs } from '../schema/mod.ts';
import { clock } from './shared.ts';

const c = capacity.c;
const j = jobs.c;
const h = hosts.c;

/** The dimension of a compute node's `capacity` number. */
export const slot = 'slot';

/** The owner name of a compute node's units. */
export function node(id: string): string {
	return `compute:${id}`;
}

/**
 * Whether the job that a unit names is still running under that claim: claimed with the saved generation, not
 * expired, by the host lifetime that took it. This is the same test the old per-claim count used.
 */
function held() {
	return sql.exists(
		sql.select({}).from(jobs).join(
			hosts,
			sql.and(h.namespace.eq(j.namespace), h.id.eq(j.host), h.generation.eq(j.host_generation)),
		).where(
			j.namespace.eq(c.namespace),
			j.id.eq(c.job),
			j.generation.eq(c.generation),
			j.state.eq('claimed'),
			j.expires.gt(clock),
		),
	);
}

/** The conditions of a free unit of one owner and dimension. */
function free(namespace: string, owner: string, dimension: string) {
	return [
		c.namespace.eq(namespace),
		c.owner.eq(owner),
		c.dimension.eq(dimension),
		sql.or(c.job.isNull(), sql.not(held())),
	] as const;
}

/**
 * Lock up to `limit` free units, passing over `except` (units this claim already holds). With `skip`, units that
 * another claim holds now are passed over, so hosts under one owner never wait for each other, and the oldest units
 * come first, because their jobs are the most likely to be done. Without `skip`, the claim waits for units in unit
 * order: every waiting claim then locks in the same order, so two of them cannot wait for each other.
 */
export function take(
	namespace: string,
	owner: string,
	dimension: string,
	limit: number,
	skip: boolean,
	except: readonly number[] = [],
) {
	return sql.select({ unit: c.unit }).from(capacity).where(
		...free(namespace, owner, dimension),
		...(except.length === 0 ? [] : [sql.not(c.unit.in(except))]),
	).orderBy(...(skip ? [c.since, c.unit] : [c.unit])).limit(limit).for(skip ? { skipLocked: true } : {});
}

/**
 * Which of the units this claim locked are still free, read with a new snapshot. Run it after `take`: when a unit
 * was locked by another claim that then committed, PostgreSQL rechecks the unit row under the lock but evaluates the
 * job test against the older snapshot of `take`, so it can still look free there.
 */
export function confirm(namespace: string, owner: string, dimension: string, units: readonly number[]) {
	return sql.select({ unit: c.unit }).from(capacity).where(
		...free(namespace, owner, dimension),
		c.unit.in(units),
	).orderBy(c.unit);
}

/** How many units are free, locked or not. A claim that locked none while some are free knows another claim holds them. */
export function available(namespace: string, owner: string, dimension: string) {
	return sql.select({ count: sql.fn.count() }).from(capacity).where(...free(namespace, owner, dimension));
}

/** Hold one locked unit for a claimed job. */
export function hold(
	namespace: string,
	owner: string,
	dimension: string,
	unit: number,
	job: { id: string; generation: number },
) {
	return sql.update(capacity, { job: job.id, generation: job.generation, since: clock }).where(
		c.namespace.eq(namespace),
		c.owner.eq(owner),
		c.dimension.eq(dimension),
		c.unit.eq(unit),
	);
}

/** Free every unit of an owner, for a node that a new generation replaces. Its old claims no longer count. */
export function clear(namespace: string, owner: string) {
	return sql.update(capacity, { job: null, generation: null }).where(c.namespace.eq(namespace), c.owner.eq(owner));
}

/** Remove the units of a dimension from `total` up, after the owner's total shrinks. */
export function shrink(namespace: string, owner: string, dimension: string, total: number) {
	return sql.remove(capacity).where(
		c.namespace.eq(namespace),
		c.owner.eq(owner),
		c.dimension.eq(dimension),
		c.unit.gte(total),
	);
}

/** Add units `from` to `to - 1` that do not exist yet. */
export function grow(namespace: string, owner: string, dimension: string, from: number, to: number) {
	const added = Array.from({ length: to - from }, (_, index) => ({
		namespace,
		owner,
		dimension,
		unit: from + index,
	}));
	return sql.insert(capacity, added).onConflict({ action: 'nothing' });
}
