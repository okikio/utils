/**
 * Capacity statements. An owner, a compute node or a session, has one row per unit of a dimension (`slot` for a node,
 * `borrow` for a session). A compute unit may also back a physical allocation that outlives its claim.
 * Either hold blocks reuse. A session borrow follows only the claim.
 *
 * `summary` reads the units of every owner for the inspector.
 *
 * Lock order: a claim locks its compute ancestors' units root first, after the host row and before any run or job.
 * A session unit is locked after its job's run, and only with `SKIP LOCKED`, so a claim never waits for one.
 * Registration replaces a node's units only after it holds the node's row for update, which waits for every claim
 * that holds a share lock on that row (see `hosts.nodeShare`).
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { json, types } from '@okikio/sql/postgres';
import { capacity, hosts, jobs } from '../schema/mod.ts';
import { clock } from './shared.ts';

const c = capacity.c;
const j = jobs.c;
const h = hosts.c;

/** The dimension of a compute node's `capacity` number. */
export const slot = 'slot';

/** The dimension of a session's `maximumBorrows` number. */
export const borrow = 'borrow';

/** The owner name of a session's units. */
export function session(id: string): string {
	return `session:${id}`;
}

/** The owner name of a compute node's units. */
export function node(id: string): string {
	return `compute:${id}`;
}

/**
 * Whether the job that a unit names is still running under that claim: claimed with the saved generation, not
 * expired, by the host lifetime that took it. This is the same test the old per-claim count used.
 */
function held() {
	// Each unit names at most one job. Keep the state and expiry checks in the projected value.
	// The job lookup can use its full primary key even when statistics favor scanning claimed jobs.
	const live = sql.scalar(
		sql.select({
			live: sql.and(
				j.generation.eq(c.generation),
				j.state.eq('claimed'),
				j.expires.gt(clock),
				sql.exists(
					sql.select({}).from(hosts).where(
						h.namespace.eq(j.namespace),
						h.id.eq(j.host),
						h.generation.eq(j.host_generation),
					),
				),
			),
		}).from(jobs).where(j.namespace.eq(c.namespace), j.id.eq(c.job)),
	);
	return sql.coalesce(live, false);
}

/**
 * The conditions of a free unit of one owner and dimension. With `under`, only units below that number count: a
 * session whose `maximumBorrows` went down keeps its higher unit rows, but they no longer admit work.
 */
function free(namespace: string, owner: string, dimension: string, under?: number) {
	return [
		c.namespace.eq(namespace),
		c.owner.eq(owner),
		c.dimension.eq(dimension),
		...(under === undefined ? [] : [c.unit.lt(under)]),
		c.allocation.isNull(),
		sql.or(c.job.isNull(), sql.not(held())),
	] as const;
}

/**
 * Lock up to `limit` free units, passing over `except` (units this claim already holds). With `skip`, units that
 * another claim holds now are passed over, so hosts under one owner never wait for each other, and the oldest units
 * come first, because their jobs are the most likely to be done. Equally old units are interchangeable.
 * Ordering only by last use lets PostgreSQL read the capacity_since index and stop once enough units are locked.
 * Waiting claims still lock in unit order so two of them cannot wait for each other.
 */
export function take(
	namespace: string,
	owner: string,
	dimension: string,
	limit: number,
	skip: boolean,
	except: readonly number[] = [],
	under?: number,
) {
	return sql.select({ unit: c.unit }).from(capacity).where(
		...free(namespace, owner, dimension, under),
		...(except.length === 0 ? [] : [sql.not(c.unit.in(except))]),
	).orderBy(...(skip ? [c.since] : [c.unit])).limit(limit).for(skip ? { skipLocked: true } : {});
}

/**
 * Which of the units this claim locked are still free, read with a new snapshot. Run it after `take`: when a unit
 * was locked by another claim that then committed, PostgreSQL rechecks the unit row under the lock but evaluates the
 * job test against the older snapshot of `take`, so it can still look free there.
 */
export function confirm(
	namespace: string,
	owner: string,
	dimension: string,
	units: readonly number[],
	under?: number,
) {
	return sql.select({ unit: c.unit }).from(capacity).where(
		...free(namespace, owner, dimension, under),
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

/** Drop old claim references on replacement. Keep external allocations until their provider confirms stop. */
export function clear(namespace: string, owner: string) {
	return sql.update(capacity, { job: null, generation: null }).where(
		c.namespace.eq(namespace),
		c.owner.eq(owner),
		c.allocation.isNull(),
	);
}

/** Remove the units of a dimension from `total` up, after the owner's total shrinks. */
export function shrink(namespace: string, owner: string, dimension: string, total: number) {
	return sql.remove(capacity).where(
		c.namespace.eq(namespace),
		c.owner.eq(owner),
		c.dimension.eq(dimension),
		c.unit.gte(total),
		c.allocation.isNull(),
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

/** How many units of an owner exist below `under`. A session that has fewer than its limit gets the rest first. */
export function present(namespace: string, owner: string, dimension: string, under: number) {
	return sql.select({ count: sql.fn.count() }).from(capacity).where(
		c.namespace.eq(namespace),
		c.owner.eq(owner),
		c.dimension.eq(dimension),
		c.unit.lt(under),
	);
}

/**
 * For the candidate scan: whether a job's saved placement leaves it room to borrow its session. True for a job with
 * no session. Otherwise true while fewer than `borrows` of the session's units below `borrows` are held, which also
 * covers a session whose rows do not exist yet. Without this test, jobs of a busy session could fill the bounded scan
 * and keep other work from being claimed.
 */
export function room<X extends sql.Expr<unknown, string>>(location: X): sql.Expr<boolean, sql.OwnersOf<X>> {
	const target = json.get(location, 'session');
	const id = json.text(target, 'id');
	const borrows = json.text(target, 'borrows').cast(types.integer);
	const busy = sql.aggregate(
		sql.select({ count: sql.fn.count() }).from(capacity).where(
			c.namespace.eq(j.namespace),
			c.owner.eq(sql.fn.concat('session:', id)),
			c.dimension.eq(borrow),
			c.unit.lt(borrows),
			c.job.isNotNull(),
			held(),
		),
	);
	return sql.or(target.isNull(), busy.lt(borrows)) as never;
}

/**
 * Units of each owner and dimension, with how many are held now, in owner and dimension order after the cursor. A unit
 * counts once even while a live claim and an external allocation both hold it.
 */
export function summary(namespace: string, after: { owner: string; dimension: string } | null, limit: number) {
	return sql.select({
		owner: c.owner,
		dimension: c.dimension,
		units: sql.fn.count(),
		held: sql.fn.count(sql.or(c.allocation.isNotNull(), sql.and(c.job.isNotNull(), held()))),
		oldest: sql.fn.min(c.since),
	}).from(capacity).where(
		c.namespace.eq(namespace),
		...(after === null ? [] : [sql.row(c.owner, c.dimension).gt([after.owner, after.dimension])]),
	).groupBy(c.owner, c.dimension).orderBy(c.owner, c.dimension).limit(limit);
}
