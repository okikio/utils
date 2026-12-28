/**
 * Inspector methods of a whole namespace: the runs of one scope and the registered hosts.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { temporal } from '@okikio/duration/temporal';
import { inspect as statements } from '../statements/mod.ts';
import { count, date, exact, timestamp, uuid } from '../stored.ts';
import { HostsSchema, InspectionOptionsSchema, QueueOptionsSchema, QueueSchema } from '../inspection.ts';
import type { Inspector } from './mod.ts';
import { type ContextType, cursor, next, run, snapshot } from './page.ts';

/** The queue and host methods of an inspector. */
export function queue(context: ContextType): Pick<Inspector, 'queue' | 'hosts'> {
	const { namespace, database } = context;
	return {
		/**
		 * Summarize saved queue states for one authorized scope. Database rows count obligations; they are
		 * not CPU utilization measurements.
		 */
		async queue(input) {
			const page = QueueOptionsSchema.parse(input), binding = JSON.stringify([namespace, page.scope, page.states]);
			const position = cursor('queue', binding, page.after, 2),
				afterTime = position === undefined ? null : timestamp(position[0]),
				afterId = position === undefined ? null : uuid(position[1]);
			return await snapshot(database, async (transaction, observedAt) => {
				const rows = await sql.rows(
					transaction,
					statements.queuePage(
						namespace,
						page.scope,
						page.states,
						afterTime === null ? null : { created: temporal.Instant.from(afterTime), id: afterId! },
						page.limit + 1,
					),
				);
				const totals = (await sql.one(transaction, statements.queueTotals(namespace, page.scope, page.states)))!;
				const due = (await sql.one(transaction, statements.queueDue(namespace, page.scope, page.states)))!;
				return QueueSchema.parse({
					observedAt,
					scope: page.scope,
					totals: {
						runs: count(totals.runs),
						paused: count(totals.paused),
						dueJobs: count(due.jobs),
						oldestRunAt: date(totals.oldest),
						oldestDueAt: date(due.oldest),
					},
					items: rows.slice(0, page.limit).map(run),
					next: rows.length > page.limit
						? next('queue', binding, [exact(rows[page.limit - 1]!.created), rows[page.limit - 1]!.id])
						: null,
				});
			});
		},
		/**
		 * Read registered host capacity and claim counts at one snapshot. A live registration does not prove
		 * a particular resource is still usable.
		 */
		async hosts(options = {}) {
			const page = InspectionOptionsSchema.parse(options),
				position = cursor('hosts', namespace, page.after, 1),
				after = position?.[0] ?? null;
			return await snapshot(database, async (transaction, observedAt) => {
				const rows = await sql.rows(transaction, statements.hostPage(namespace, after, page.limit + 1));
				return HostsSchema.parse({
					observedAt,
					items: rows.slice(0, page.limit).map((row) => {
						const accepting = row.live && !row.draining;
						return {
							id: row.id,
							generation: row.generation,
							engine: row.engine,
							definitions: row.definitions,
							draining: row.draining,
							live: row.live,
							leaseUntil: date(row.expires),
							activations: {
								limit: row.activations,
								active: count(row.active_runs),
								free: accepting ? Math.max(0, row.activations - count(row.active_runs)) : 0,
								expired: count(row.expired_runs),
							},
							activities: {
								limit: row.activities,
								active: count(row.active_jobs),
								free: accepting ? Math.max(0, row.activities - count(row.active_jobs)) : 0,
								expired: count(row.expired_jobs),
							},
						};
					}),
					next: rows.length > page.limit ? next('hosts', namespace, [rows[page.limit - 1]!.id]) : null,
				});
			});
		},
	};
}
