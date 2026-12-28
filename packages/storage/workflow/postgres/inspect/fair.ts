/**
 * Inspector methods of fair scheduling: scope and key policies with live counts, capacity units and per-minute claim
 * aggregates. Counts are read from `jobs` and `capacity` in the call's snapshot, so they match what a claim sees.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { type Temporal, temporal } from '@okikio/duration/temporal';
import { capacity, operations } from '../statements/mod.ts';
import { count, date, exact, timestamp } from '../stored.ts';
import { InspectionOptionsSchema } from '../inspection.ts';
import {
	CapacitySchema,
	DispatchesOptionsSchema,
	DispatchesSchema,
	KeysSchema,
	ScopesOptionsSchema,
	ScopesSchema,
} from './schemas.ts';
import type { Inspector } from './mod.ts';
import { type ContextType, cursor, next, snapshot } from './page.ts';

/** A stored rate as starts per second, or `null` when the row has none. */
function rate(rateMilli: number | null, burst: number | null) {
	return rateMilli === null ? null : { perSecond: rateMilli / 1000, burst: burst ?? 1 };
}

/** The rate's next free start, or `null` when it is already free at `at`. */
function upcoming(tat: Temporal.Instant | null, at: Temporal.Instant): string | null {
	if (tat === null || temporal.Instant.compare(tat, at) <= 0) return null;
	return date(tat);
}

/** The fairness methods of an inspector. */
export function fair(context: ContextType): Pick<Inspector, 'scopes' | 'constraints' | 'capacity' | 'dispatches'> {
	const { namespace, database } = context;
	return {
		/** Read scope policies at or under a prefix, with ready and live claimed jobs of each subtree. */
		async scopes(options = {}) {
			const page = ScopesOptionsSchema.parse(options), binding = JSON.stringify([namespace, page.prefix]);
			const after = cursor('scopes', binding, page.after, 1)?.[0] ?? null;
			return await snapshot(database, async (transaction, observedAt, at) => {
				const rows = await sql.rows(transaction, operations.scopePage(namespace, page.prefix, after, page.limit + 1));
				return ScopesSchema.parse({
					observedAt,
					items: rows.slice(0, page.limit).map((row) => ({
						path: row.path,
						weight: row.weight,
						maxActive: row.max_active,
						rate: rate(row.rate_milli, row.burst),
						topBand: row.top_band,
						paused: row.paused,
						revision: row.revision,
						nextStartAt: upcoming(row.next_start, at),
						ready: count(row.ready),
						claimed: count(row.claimed),
					})),
					next: rows.length > page.limit ? next('scopes', binding, [rows[page.limit - 1]!.path]) : null,
				});
			});
		},
		/** Read constraint keys, such as `host:example.com`, with the live claims that name each one. */
		async constraints(options = {}) {
			const page = InspectionOptionsSchema.parse(options);
			const after = cursor('constraints', namespace, page.after, 1)?.[0] ?? null;
			return await snapshot(database, async (transaction, observedAt, at) => {
				const rows = await sql.rows(transaction, operations.keyPage(namespace, after, page.limit + 1));
				return KeysSchema.parse({
					observedAt,
					items: rows.slice(0, page.limit).map((row) => ({
						key: row.key,
						maxActive: row.max_active,
						rate: rate(row.rate_milli, row.burst),
						paused: row.paused,
						revision: row.revision,
						nextStartAt: upcoming(row.next_start, at),
						claimed: count(row.claimed),
					})),
					next: rows.length > page.limit ? next('constraints', namespace, [rows[page.limit - 1]!.key]) : null,
				});
			});
		},
		/** Read the capacity units of each owner and dimension, and how many of them claims hold now. */
		async capacity(options = {}) {
			const page = InspectionOptionsSchema.parse(options);
			const position = cursor('capacity', namespace, page.after, 2);
			const after = position === undefined ? null : { owner: position[0]!, dimension: position[1]! };
			return await snapshot(database, async (transaction, observedAt) => {
				const rows = await sql.rows(transaction, capacity.summary(namespace, after, page.limit + 1));
				const last = rows[page.limit - 1];
				return CapacitySchema.parse({
					observedAt,
					items: rows.slice(0, page.limit).map((row) => ({
						owner: row.owner,
						dimension: row.dimension,
						units: count(row.units),
						held: count(row.held),
						free: count(row.units) - count(row.held),
					})),
					next: rows.length > page.limit ? next('capacity', namespace, [last!.owner, last!.dimension]) : null,
				});
			});
		},
		/**
		 * Read the per-minute claim totals of one scope prefix of at most 3 segments (`''` is the namespace) in a time
		 * range. Rows older than 14 days are deleted by `prune`.
		 */
		async dispatches(options) {
			const page = DispatchesOptionsSchema.parse(options);
			const binding = JSON.stringify([namespace, page.scope, page.from, page.to]);
			const position = cursor('dispatches', binding, page.after, 1);
			const after = position === undefined ? null : temporal.Instant.from(timestamp(position[0]));
			const range = { from: temporal.Instant.from(page.from), to: temporal.Instant.from(page.to) };
			return await snapshot(database, async (transaction, observedAt) => {
				const rows = await sql.rows(
					transaction,
					operations.dispatchPage(namespace, page.scope, range, after, page.limit + 1),
				);
				return DispatchesSchema.parse({
					observedAt,
					scope: page.scope,
					items: rows.slice(0, page.limit).map((row) => ({
						minute: date(row.minute),
						dispatched: count(row.dispatched),
						cost: count(row.cost),
						waitMs: {
							total: Math.floor(count(row.wait_ns_sum) / 1_000_000),
							max: Math.floor(count(row.wait_ns_max) / 1_000_000),
						},
					})),
					next: rows.length > page.limit ? next('dispatches', binding, [exact(rows[page.limit - 1]!.minute)]) : null,
				});
			});
		},
	};
}
