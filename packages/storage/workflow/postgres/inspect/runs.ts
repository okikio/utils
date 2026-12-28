/**
 * Inspector methods of one run: the run with a page of its jobs, its attempts, waits, progress and history. Each call
 * first checks the whole saved identity of the reference in the same snapshot.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { ExecutionError } from '@okikio/workflow/execution';
import { inspect as statements } from '../statements/mod.ts';
import { count, date, integer, object, sequence, uuid } from '../stored.ts';
import {
	AttemptsSchema,
	HistorySchema,
	InspectionOptionsSchema,
	InspectionSchema,
	ProgressSchema,
	WaitsSchema,
} from '../inspection.ts';
import type { Inspector } from './mod.ts';
import { type ContextType, cursor, next, owner, reference, snapshot } from './page.ts';

/** The run methods of an inspector. */
export function runs(
	context: ContextType,
): Pick<Inspector, 'inspect' | 'attempts' | 'waits' | 'progress' | 'history'> {
	const { namespace, database } = context;
	return {
		/**
		 * Read the run and one bounded page of its jobs from one database snapshot. Omit business payloads;
		 * this read grants no execution authority.
		 */
		async inspect(input, options = {}) {
			const { ref, binding } = reference(namespace, input), page = InspectionOptionsSchema.parse(options);
			const position = cursor('inspect', binding, page.after, 1);
			const after = position === undefined ? null : uuid(position[0]);
			return await snapshot(database, async (transaction, observedAt) => {
				const current = await owner(transaction, ref);
				const rows = await sql.rows(transaction, statements.jobPage(namespace, ref.id, after, page.limit + 1));
				const totals = (await sql.one(transaction, statements.totals(namespace, ref.id)))!;
				return InspectionSchema.parse({
					observedAt,
					run: current,
					totals: {
						jobs: count(totals.jobs),
						readyJobs: count(totals.ready),
						claimedJobs: count(totals.claimed),
						waitingInstructions: count(totals.waiting),
						attempts: count(totals.attempts),
						progress: count(totals.progress),
						historyEvents: count(totals.history_events),
						historyBytes: count(totals.history_bytes),
					},
					jobs: rows.slice(0, page.limit).map((row) => ({
						id: row.id,
						operation: row.path,
						definition: row.definition,
						state: row.state,
						finalizer: row.finalizer,
						generation: row.generation,
						attempt: row.sequence,
						attemptBudget: row.budget,
						availableAt: date(row.available),
						deadlineAt: date(row.deadline),
						leaseUntil: date(row.expires),
						host: row.host,
						hostGeneration: row.host_generation,
						outcomeType: row.outcome_type,
					})),
					next: rows.length > page.limit ? next('inspect', binding, [rows[page.limit - 1]!.id]) : null,
				});
			});
		},
		/**
		 * List recorded tries in job/generation order. Each cursor stays bound to this run and optional job
		 * filter.
		 */
		async attempts(input, options = {}) {
			const checked = object(options, ['limit', 'after', 'job']);
			const page = InspectionOptionsSchema.parse({
				...(checked.limit === undefined ? {} : { limit: checked.limit }),
				...(checked.after === undefined ? {} : { after: checked.after }),
			});
			const { ref, binding: identity } = reference(namespace, input);
			const job = checked.job === undefined ? null : uuid(checked.job), binding = JSON.stringify([identity, job]);
			const position = cursor('attempts', binding, page.after, 2);
			const afterJob = position === undefined ? null : uuid(position[0]),
				afterGeneration = position === undefined ? 0 : integer(Number(position[1]));
			return await snapshot(database, async (transaction, observedAt, at) => {
				await owner(transaction, ref);
				if (
					job !== null &&
					(await sql.rows(transaction, statements.job(namespace, ref.id, job))).length !== 1
				) throw new ExecutionError('inspection_reference');
				const rows = await sql.rows(
					transaction,
					statements.attemptPage(namespace, ref.id, {
						job,
						after: afterJob === null ? null : { job: afterJob, generation: afterGeneration },
						limit: page.limit + 1,
					}),
				);
				return AttemptsSchema.parse({
					observedAt,
					items: rows.slice(0, page.limit).map((row) => ({
						job: row.job,
						operation: row.path,
						generation: row.generation,
						attempt: row.sequence,
						state: row.state,
						startedAt: date(row.started),
						endedAt: date(row.ended),
						// Time from the attempt's start to its end, or to the snapshot while it still runs.
						elapsedMs: Math.max(
							0,
							Math.floor(Number((row.ended ?? at).epochNanoseconds - row.started.epochNanoseconds) / 1_000_000),
						),
						outcomeType: row.outcome_type,
					})),
					next: rows.length > page.limit
						? next('attempts', binding, [rows[page.limit - 1]!.job, String(rows[page.limit - 1]!.generation)])
						: null,
				});
			});
		},
		/**
		 * List saved timer, event and child waits for this run. Reading them neither wakes the workflow nor
		 * renews its permission.
		 */
		async waits(input, options = {}) {
			const { ref, binding } = reference(namespace, input), page = InspectionOptionsSchema.parse(options);
			const position = cursor('waits', binding, page.after, 1), after = position?.[0] ?? null;
			return await snapshot(database, async (transaction, observedAt) => {
				await owner(transaction, ref);
				const rows = await sql.rows(transaction, statements.waitPage(namespace, ref.id, after, page.limit + 1));
				return WaitsSchema.parse({
					observedAt,
					items: rows.slice(0, page.limit).map((row) => ({
						operation: row.path,
						type: row.type,
						dueAt: date(row.due),
						child: row.child,
						event: row.event,
						resolved: row.resolved,
						outcomeType: row.outcome_type,
					})),
					next: rows.length > page.limit ? next('waits', binding, [rows[page.limit - 1]!.path]) : null,
				});
			});
		},
		/**
		 * Read progress metadata rather than payload values. A latest report does not establish that the
		 * whole run completed.
		 */
		async progress(input, options = {}) {
			const { ref, binding } = reference(namespace, input), page = InspectionOptionsSchema.parse(options);
			const position = cursor('progress', binding, page.after, 2),
				afterJob = position === undefined ? null : uuid(position[0]),
				afterEffect = position?.[1] ?? '';
			return await snapshot(database, async (transaction, observedAt) => {
				await owner(transaction, ref);
				const rows = await sql.rows(
					transaction,
					statements.progressPage(
						namespace,
						ref.id,
						afterJob === null ? null : { job: afterJob, effect: afterEffect },
						page.limit + 1,
					),
				);
				return ProgressSchema.parse({
					observedAt,
					items: rows.slice(0, page.limit).map((row) => ({
						job: row.job,
						operation: row.path,
						effect: row.effect,
						generation: row.generation,
						attempt: row.attempt,
						sequence: row.sequence,
						revision: row.revision,
						reportedAt: date(row.reported_at),
						bytes: row.bytes,
					})),
					next: rows.length > page.limit
						? next('progress', binding, [rows[page.limit - 1]!.job, rows[page.limit - 1]!.effect])
						: null,
				});
			});
		},
		/**
		 * Read committed lifecycle changes after the supplied cursor. The saved sequence allows a caller to
		 * resume the timeline across polls.
		 */
		async history(input, options = {}) {
			const { ref, binding } = reference(namespace, input), page = InspectionOptionsSchema.parse(options);
			const position = cursor('history', binding, page.after, 1),
				after = position === undefined ? null : sequence(position[0]);
			return await snapshot(database, async (transaction, observedAt) => {
				await owner(transaction, ref);
				const range = (await sql.one(transaction, statements.historyRange(namespace, ref.id)))!;
				const totals = {
					first: range.first === null ? null : String(range.first),
					last: range.last === null ? null : String(range.last),
					count: range.count,
					bytes: range.bytes,
				};
				if (after !== null && (totals.first === null || BigInt(after) < BigInt(totals.first) - 1n)) {
					throw new ExecutionError('inspection_history_gap');
				}
				if (after !== null && BigInt(after) > BigInt(totals.last!)) throw new ExecutionError('inspection_cursor');
				const first = range.kind === null ? undefined : { kind: range.kind };
				const rows = (await sql.rows(
					transaction,
					statements.historyPage(namespace, ref.id, after === null ? null : Number(after), page.limit + 1),
				)).map((row) => ({ ...row, sequence: String(row.sequence) }));
				// A cursor must not silently skip deleted lifecycle evidence. Validate
				// the lookahead row too before advertising a resumable next page.
				let expected = after === null ? BigInt(totals.first ?? '1') : BigInt(after) + 1n;
				for (const row of rows) {
					if (BigInt(row.sequence) !== expected) throw new ExecutionError('inspection_history_gap');
					expected++;
				}
				// Return a tail cursor even at the current end. It can catch subsequent commits after restart.
				const tail = rows[Math.min(rows.length, page.limit) - 1]?.sequence ?? after;
				let coverage: 'empty' | 'retained' | 'migration' | 'created';
				if (totals.first === null) coverage = 'empty';
				else if (totals.first !== '1') coverage = 'retained';
				else coverage = first?.kind === 'baseline' ? 'migration' : 'created';
				const hasTail = tail !== null && tail !== undefined;
				return HistorySchema.parse({
					observedAt,
					coverage,
					availableFrom: totals.first,
					through: totals.last,
					events: count(totals.count),
					bytes: count(totals.bytes),
					hasGaps: totals.first === null
						? false
						: BigInt(totals.count) !== BigInt(totals.last!) - BigInt(totals.first) + 1n,
					hasMore: rows.length > page.limit,
					items: rows.slice(0, page.limit).map((row) => ({
						sequence: row.sequence,
						recordedAt: date(row.recorded_at),
						kind: row.kind,
						job: row.job_id,
						priorState: row.prior_state,
						state: row.state,
						control: { paused: row.paused, revision: row.control_revision },
						epoch: row.epoch,
						action: row.action,
						actor: row.actor,
						hasReason: row.has_reason,
					})),
					next: hasTail ? next('history', binding, [tail]) : null,
				});
			});
		},
	};
}
