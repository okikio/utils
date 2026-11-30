/**
 * Inspect saved execution metadata through a borrowed pool. Reads never claim, renew, recover, or
 * migrate work. @module
 */
import * as sql from '@okikio/sql/postgres';
import type { Executor } from '@okikio/sql/postgres';
import { readOnly, type Source } from './connection.ts';
import type { Temporal } from '@okikio/duration/temporal';
import { inspect as statements } from './statements/mod.ts';

import * as schema from '@okikio/schema';
import { temporal } from '@okikio/duration/temporal';
import { ExecutionError, ReferenceSchema } from '@okikio/workflow/execution';
import type { ReferenceType } from '@okikio/workflow/execution';
import { count, date, exact, integer, object, sequence, storedText, text, timestamp, uuid } from './stored.ts';
import {
	AttemptsSchema,
	HistorySchema,
	HostsSchema,
	type InspectedAttemptsType,
	type InspectedHistoryType,
	type InspectedHostsType,
	type InspectedProgressType,
	type InspectedQueueType,
	InspectedRunSchema,
	type InspectedRunType,
	type InspectedWaitsType,
	InspectionOptionsSchema,
	type InspectionOptionsType,
	InspectionSchema,
	type InspectionType,
	ProgressSchema,
	type QueueOptions,
	QueueOptionsSchema,
	QueueSchema,
	WaitsSchema,
} from './inspection.ts';
export {
	AttemptsSchema,
	HistorySchema,
	HostsSchema,
	InspectedJobSchema,
	InspectedRunSchema,
	InspectionOptionsSchema,
	InspectionSchema,
	ProgressSchema,
	QueueOptionsSchema,
	QueueSchema,
	WaitsSchema,
} from './inspection.ts';
export type {
	InspectedAttemptsType,
	InspectedHistoryType,
	InspectedHostsType,
	InspectedProgressType,
	InspectedQueueType,
	InspectedRunType,
	InspectedWaitsType,
	InspectionOptionsType,
	InspectionType,
	QueueOptions,
} from './inspection.ts';

/**

 * Read-only methods use one repeatable-read transaction per call. Cursors do not hold snapshots

 * across calls.

 */
export interface Inspector {
	/** Inspect one exact reference and a page of its activity jobs. */
	inspect(ref: ReferenceType, options?: InspectionOptionsType): Promise<InspectionType>;
	/** Read attempts, optionally for one job belonging to this exact run. */
	attempts(
		ref: ReferenceType,
		options?: InspectionOptionsType & { readonly job?: string },
	): Promise<InspectedAttemptsType>;
	/** Read saved timer, event, and child waits, without their payloads. */
	waits(ref: ReferenceType, options?: InspectionOptionsType): Promise<InspectedWaitsType>;
	/** Read latest accepted progress metadata; use client.watch for current application progress values. */
	progress(ref: ReferenceType, options?: InspectionOptionsType): Promise<InspectedProgressType>;
	/**
	 * Resume durable lifecycle history. A removed cursor prefix or interior hole raises
	 * inspection_history_gap.
	 */
	history(ref: ReferenceType, options?: InspectionOptionsType): Promise<InspectedHistoryType>;
	/** List a caller-authorized scope; unfinished states are the default. */
	queue(options: QueueOptions): Promise<InspectedQueueType>;
	/** List namespace-level host registration and claim capacity. */
	hosts(options?: InspectionOptionsType): Promise<InspectedHostsType>;
}

/** Cursor bindings prevent accidental cross-view or cross-tenant reuse; they are not authentication tokens. */
function cursor(
	operation: string,
	binding: string,
	after: string | undefined,
	length: number,
): readonly string[] | undefined {
	if (after === undefined) return undefined;
	try {
		const data = object(JSON.parse(after), ['version', 'operation', 'binding', 'position']);
		if (
			data.version !== 1 || data.operation !== operation || data.binding !== binding || !Array.isArray(data.position) ||
			data.position.length !== length
		) schema.reject('Cursor binding differs.');
		return data.position.map(storedText);
	} catch {
		throw new ExecutionError('inspection_cursor');
	}
}
/** A cursor remains usable after a process restart; only the supplied database owns its position. */
function next(operation: string, binding: string, position: readonly string[]): string {
	return JSON.stringify({ version: 1, operation, binding, position });
}
/** Canonical reference binding includes the whole definition, not only the UUID. */
function reference(namespace: string, input: ReferenceType): { ref: ReferenceType; binding: string } {
	const ref = ReferenceSchema.parse(input);
	if (ref.namespace !== namespace) throw new ExecutionError('inspection_reference');
	ref.id = ref.id.toLowerCase();
	return {
		ref,
		binding: JSON.stringify([
			ref.namespace,
			ref.id,
			ref.scope,
			ref.definition.kind,
			ref.definition.id,
			ref.definition.version,
		]),
	};
}
/** SQL rows are untrusted driver data; the published schema validates their serialized projection. */
function run(
	row: sql.RowOfShape<ReturnType<typeof statements.owner> extends sql.Select<infer S> ? S : never>,
): InspectedRunType {
	return InspectedRunSchema.parse({
		ref: {
			id: row.id,
			namespace: row.namespace,
			scope: row.scope,
			definition: { kind: row.kind, id: row.definition, version: row.version },
		},
		state: row.state,
		control: { paused: row.paused, revision: row.control_revision },
		epoch: row.epoch,
		generation: row.generation,
		family: row.family,
		parent: row.parent,
		chain: { root: row.chain_root, index: row.chain_index, continuedTo: row.continued_to },
		createdAt: date(row.created),
		updatedAt: date(row.updated_at),
		finishedAt: date(row.finished_at),
		leaseUntil: date(row.expires),
		host: row.host,
		hostGeneration: row.host_generation,
		outcomeType: row.outcome_type,
		hasReason: row.has_reason,
		policy: { id: row.policy_id, version: row.policy_version },
	});
}
/** Verify the entire saved identity in the same transaction as every run-specific read. */
async function owner(tx: Executor, ref: ReferenceType): Promise<InspectedRunType> {
	const rows = await sql.rows(tx, statements.owner(ref.namespace, ref));
	if (rows.length !== 1) throw new ExecutionError('inspection_reference');
	return run(rows[0]!);
}
/** Use database time for ages and one MVCC snapshot for all counts and rows returned by a method. */
async function snapshot<Value>(
	database: Source,
	read: (tx: Executor, observedAt: string, at: Temporal.Instant) => Promise<Value>,
): Promise<Value> {
	return await readOnly(database, async (tx) => {
		await sql.execute(tx, statements.timeout);
		const at = (await sql.one(tx, statements.observed))!.at;
		return await read(tx, date(at)!, at);
	});
}

/**
 * Create an inspector without opening connections, migrating, or taking ownership of the pool.
 * Authorize run references and queue scopes in the application. Each call has a five-second statement
 * timeout and at most 100 returned rows. Aggregate counts may still scan the selected run or scope.
 *
 * @example
 * ```ts
 * const operations = postgres.inspector({ database, namespace: 'imports' });
 * const current = await operations.inspect(ref);
 * const changes = await operations.history(ref, { limit: 50 });
 * // Consume pages while changes.hasMore. Persist changes.next to catch later commits after restart.
 * ```
 */
export function inspector(options: { readonly database: Source; readonly namespace: string }): Inspector {
	const namespace = text(options.namespace, 128);
	const database = options.database;
	return {
		/**
		 * Read the run and one bounded page of its jobs from one database snapshot. Omit business payloads;
		 * this read grants no execution authority.
		 */
		async inspect(input, options = {}) {
			const { ref, binding } = reference(namespace, input), page = InspectionOptionsSchema.parse(options);
			const position = cursor('inspect', binding, page.after, 1);
			const after = position === undefined ? null : uuid(position[0]);
			return await snapshot(database, async (tx, observedAt) => {
				const current = await owner(tx, ref);
				const rows = await sql.rows(tx, statements.jobPage(namespace, ref.id, after, page.limit + 1));
				const totals = (await sql.one(tx, statements.totals(namespace, ref.id)))!;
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
			return await snapshot(database, async (tx, observedAt, at) => {
				await owner(tx, ref);
				if (
					job !== null &&
					(await sql.rows(tx, statements.job(namespace, ref.id, job))).length !== 1
				) throw new ExecutionError('inspection_reference');
				const rows = await sql.rows(
					tx,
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
			return await snapshot(database, async (tx, observedAt) => {
				await owner(tx, ref);
				const rows = await sql.rows(tx, statements.waitPage(namespace, ref.id, after, page.limit + 1));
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
			return await snapshot(database, async (tx, observedAt) => {
				await owner(tx, ref);
				const rows = await sql.rows(
					tx,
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
			return await snapshot(database, async (tx, observedAt) => {
				await owner(tx, ref);
				const range = (await sql.one(tx, statements.historyRange(namespace, ref.id)))!;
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
					tx,
					statements.historyPage(namespace, ref.id, after === null ? null : Number(after), page.limit + 1),
				)).map((row) => ({ ...row, sequence: String(row.sequence) }));
				// A cursor must not silently skip deleted lifecycle evidence. Validate
				// the lookahead row too before advertising a resumable next page.
				let expected = after === null ? (totals.first === null ? 1n : BigInt(totals.first)) : BigInt(after) + 1n;
				for (const row of rows) {
					if (BigInt(row.sequence) !== expected) throw new ExecutionError('inspection_history_gap');
					expected++;
				}
				// Return a tail cursor even at the current end. It can catch subsequent commits after restart.
				const tail = rows[Math.min(rows.length, page.limit) - 1]?.sequence ?? after;
				return HistorySchema.parse({
					observedAt,
					coverage: totals.first === null
						? 'empty'
						: totals.first !== '1'
						? 'retained'
						: first?.kind === 'baseline'
						? 'migration'
						: 'created',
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
					next: tail === null || tail === undefined ? null : next('history', binding, [tail]),
				});
			});
		},
		/**
		 * Summarize saved queue states for one authorized scope. Database rows count obligations; they are
		 * not CPU utilization measurements.
		 */
		async queue(input) {
			const page = QueueOptionsSchema.parse(input), binding = JSON.stringify([namespace, page.scope, page.states]);
			const position = cursor('queue', binding, page.after, 2),
				afterTime = position === undefined ? null : timestamp(position[0]),
				afterId = position === undefined ? null : uuid(position[1]);
			return await snapshot(database, async (tx, observedAt) => {
				const rows = await sql.rows(
					tx,
					statements.queuePage(
						namespace,
						page.scope,
						page.states,
						afterTime === null ? null : { created: temporal.Instant.from(afterTime), id: afterId! },
						page.limit + 1,
					),
				);
				const totals = (await sql.one(tx, statements.queueTotals(namespace, page.scope, page.states)))!;
				const due = (await sql.one(tx, statements.queueDue(namespace, page.scope, page.states)))!;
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
			return await snapshot(database, async (tx, observedAt) => {
				const rows = await sql.rows(tx, statements.hostPage(namespace, after, page.limit + 1));
				return HostsSchema.parse({
					observedAt,
					items: rows.slice(0, page.limit).map((row) => ({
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
							free: row.live && !row.draining ? Math.max(0, row.activations - count(row.active_runs)) : 0,
							expired: count(row.expired_runs),
						},
						activities: {
							limit: row.activities,
							active: count(row.active_jobs),
							free: row.live && !row.draining ? Math.max(0, row.activities - count(row.active_jobs)) : 0,
							expired: count(row.expired_jobs),
						},
					})),
					next: rows.length > page.limit ? next('hosts', namespace, [rows[page.limit - 1]!.id]) : null,
				});
			});
		},
	};
}
