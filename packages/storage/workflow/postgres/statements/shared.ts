/**
 * Expressions and locks that several workflow statement modules share.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { fn, json, types } from '@okikio/sql/postgres';
import type { Temporal } from '@okikio/duration/temporal';
import { events, instructions, progress, runs } from '../schema/mod.ts';

/** Filter ready work before sorting, limiting or charging a tenant. Unrestricted registrations omit the predicate. */
export function policyFilter(hashes?: readonly string[]) {
	return hashes === undefined ? [] : [runs.c.policyhash.in([...hashes])];
}

/** Run states in which jobs, waits and cleanup can still make progress. */
export const live = ['ready', 'waiting', 'advancing', 'settling'] as const;

/**
 * The namespace of the row that joins another one by its ID.
 *
 * With a plain column, PostgreSQL sees that both namespaces equal the parameter, and it can look up the second row by
 * the namespace alone. It does that for a namespace that is newer than the last ANALYZE, because it expects one row
 * there. A tenant that just queued thousands of jobs then pays a scan of all its runs for each job, and the statement
 * reaches its timeout. The function hides the parameter, so the search uses the whole key: namespace and ID.
 */
export function keyed<X extends sql.Expr<string, string>>(namespace: X): sql.Expr<string, sql.OwnersOf<X>> {
	return fn.concat(namespace) as never;
}

/** The database clock. Leases and timers always use it, never a host clock. */
export const clock: sql.Expr<Temporal.Instant> = fn.clockTimestamp();

/** The time `milliseconds` after now, in database time. */
export function after(milliseconds: number): sql.Expr<Temporal.Instant> {
	return sql.later(clock, milliseconds);
}

const hash = sql.declare('hashtextextended', [types.text(), types.bigint], types.bigint);
const lock = sql.declare('pg_advisory_xact_lock', [types.bigint], types.empty);

/**
 * Advisory lock keys. Each key names one kind of decision. The lock name adds the narrow subject, such as one
 * idempotency key, one policy, one host or one compute node, so unrelated decisions do not wait for each other.
 *
 * Lock order, when one transaction takes several: `capacity` (host) before any row lock of a claim. Registration takes
 * `placement` per node, root first, before it writes rows. Duplicate submissions are decided by the unique dedupe
 * index, and shared compute capacity by unit rows (`statements/capacity.ts`), not by locks. Retired keys, never to
 * be reused: 776161004 (the namespace-wide admission lock) and 776161011 (one compute node's capacity check).
 */
export const keys = {
	/** One host's free-slot check. */
	capacity: 776161005n,
	/** One compute node's registration and replacement. */
	placement: 776161009n,
	/** One policy's pending-root limits. */
	usage: 776161010n,
	/** Serialize application requests before a callback can write a business row. */
	request: 776161011n,
} as const;

/** Hold a transaction lock named by text and a fixed key, until the transaction ends. */
export function named(name: string, key: bigint): sql.Statement<{ locked: undefined }> {
	return sql.select({ locked: lock(hash(name, key)) });
}

/** Sum one source separately. Joining these tables would count each instruction
 * once per matching event or progress report. */
function total(table: typeof instructions | typeof events | typeof progress, namespace: string, run: string) {
	return sql.aggregate(
		sql.select({ bytes: sql.coalesce(fn.sum(table.c.bytes), 0) }).from(table).where(
			table.c.namespace.eq(namespace),
			table.c.run.eq(run),
		),
	);
}

/** Add the two history sources that are independent of the instruction scan. */
export function reportedBytes(namespace: string, run: string) {
	return sql.add(total(events, namespace, run), total(progress, namespace, run));
}

/** Bytes of retained history for a run: instructions, events and progress reports share one budget. */
export function history(namespace: string, run: string): sql.Statement<{ bytes: number }> {
	return sql.select({ bytes: sql.add(total(instructions, namespace, run), reportedBytes(namespace, run)) });
}

/** Whether a saved time has passed, by the database clock. */
export function due(at: Temporal.Instant): sql.Statement<{ due: boolean }> {
	return sql.select({ due: sql.value(at, types.timestamptz).lte(clock) });
}

/** The database time `milliseconds` from now. */
export function later(milliseconds: number): sql.Statement<{ at: Temporal.Instant }> {
	return sql.select({ at: after(milliseconds) });
}

/** Bound waits inside an adapter transaction; the borrowed pool's defaults stay unchanged. */
export function limits() {
	return sql.select({
		statement: fn.setLocal('statement_timeout', '5000ms'),
		lock: fn.setLocal('lock_timeout', '2000ms'),
		idle: fn.setLocal('idle_in_transaction_session_timeout', '10000ms'),
		transaction: fn.setLocal('transaction_timeout', '10000ms'),
	});
}

/**
 * Bind a large path set once. A wide tree can exceed the PostgreSQL parameter limit when each
 * path has its own placeholder. Short lists keep the indexed lookup used by ordinary claims.
 * For wider lists the scalar subquery lets PostgreSQL parse the parameter once. Without it a
 * generic plan can repeat the text-to-JSON conversion for every node. Only absent keys yield NULL.
 */
export function withinPaths<const O extends string>(
	column: sql.Column<string, O>,
	paths: readonly string[],
): sql.Expr<boolean, NoInfer<O>> {
	if (paths.length <= 256) return column.in([...paths]);
	const keys = Object.fromEntries(paths.map((path) => [path, true]));
	const lookup = sql.scalar(sql.select({ keys: sql.value(keys, types.jsonb()) }));
	return json.text(lookup, column).isNotNull();
}
