/**
 * The workflow schema and its migration, built with `@okikio/sql`. Importing runs nothing; `migrate()` in
 * `postgresjs.ts` runs these statements under the migration lock.
 *
 * Revision 1 saved the queue and progress. Revision 2 added operator control, completion-based retention and run
 * history. Revision 3 added placement. Revision 4 added fair scheduling: the `nodes`, `scopes` and `constraints`
 * tables, the run's `priority`, and each job's leaf, lane, class, demand, cost and constraint keys. Revision 5 added
 * the `capacity` units of compute nodes. Revision 6 added the `dispatches` claim aggregates and the `changes` audit of
 * operator controls. Revision 7 records which policies each host accepts and copies each immutable policy
 * fingerprint to its pending jobs. Revision 8 keeps compute units reserved until external work stops.
 * Revision 9 stores one transaction result per scoped request until the run is pruned.
 * Revision 10 backfills replay budgets and wakes clients on committed results.
 * Every statement is idempotent. To upgrade, run {@link install} again in this order.
 *
 * ```text
 * create tables -> add newer columns -> backfill -> set not null -> replace the state check
 *   -> record history baselines -> job lanes and leaves -> indexes -> trigger functions -> triggers
 *   -> record the revision
 * ```
 *
 * Two steps of the upgrade are TypeScript, in `migrations.ts`, because they need the scope parser: stored scopes that
 * break the path rules are escaped before {@link install}, and the tree nodes of every pending leaf are created after
 * it.
 *
 * Indexes come after the added columns, because an index of an older table can name a column the upgrade adds.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { fn, json, trigger, types } from '@okikio/sql/postgres';
import { routines, triggers } from './triggers.ts';
import {
	capacity,
	events,
	hosts,
	instructions,
	jobs,
	name,
	pending,
	progress,
	runEvents,
	runs,
	runStates,
	tables,
	terminal,
	version as versions,
} from './tables/mod.ts';

export * from './tables/mod.ts';

/** The revision this module installs. */
export const revision = 10;

const lock = sql.declare('pg_advisory_xact_lock', [types.bigint], types.empty);
const share = sql.declare('pg_advisory_xact_lock_shared', [types.bigint], types.empty);

/** The fixed key that serializes migrations and host registration. */
const migrationKey = 776161003n;

/** Serializes migrations. */
export const migrationLock: sql.Statement<{ locked: undefined }> = sql.select({ locked: lock(migrationKey) });

/** Lets registrations run together while keeping a migration out. */
export const registrationLock: sql.Statement<{ locked: undefined }> = sql.select({ locked: share(migrationKey) });

/** Whether the version and hosts tables exist. Either may be missing before the first migration. */
export const present: sql.Statement<{ version: boolean; hosts: boolean }> = sql.select({
	version: fn.tableExists(name, versions.name),
	hosts: fn.tableExists(name, hosts.name),
});

/** The stored revision. */
export const stored: sql.Statement<{ version: number }> = sql.select({ version: versions.c.version }).from(versions)
	.where(versions.c.id);

/** One live host that is not draining. An upgrade waits until there is none. */
export const activeHost: sql.Statement<{ id: string }> = sql.select({ id: hosts.c.id }).from(hosts).where(
	sql.not(hosts.c.draining),
	hosts.c.expires.gt(fn.clockTimestamp()),
).limit(1);

/** Bound lock waits while the migration changes tables that workers use. */
export const lockTimeout: sql.Statement<{ timeout: string }> = sql.select({
	timeout: fn.setLocal('lock_timeout', '5000ms'),
});

/** Columns added after revision 1, in the order the upgrade adds them. */
const added: readonly [sql.Table<sql.Columns>, string, sql.AddColumnOptions?][] = [
	[runs, 'trace'],
	[instructions, 'parent'],
	[instructions, 'branches'],
	[instructions, 'event'],
	[instructions, 'event_key'],
	[runs, 'paused'],
	[runs, 'control_revision'],
	[capacity, 'allocation'],
	[runs, 'updated_at'],
	[runs, 'finished_at'],
	// Older runs get their own ID as chain root before the column requires a value.
	[runs, 'chain_root', { backfill: true }],
	[runs, 'chain_index'],
	[runs, 'continued_to'],
	[runs, 'continuation'],
	[progress, 'reported_at'],
	[runs, 'location'],
	[jobs, 'location'],
	[jobs, 'affinity'],
	[hosts, 'compute'],
	[hosts, 'affinity'],
	[hosts, 'policy_hashes'],
	[runs, 'priority'],
	[runs, 'request_hash'],
	[runs, 'request_result'],
	[runs, 'instruction_count'],
	[runs, 'history_bytes'],
	[jobs, 'leaf'],
	[jobs, 'lane'],
	[jobs, 'policyhash'],
	[jobs, 'class'],
	[jobs, 'demand'],
	[jobs, 'cost'],
	[jobs, 'charged'],
	[jobs, 'constraints'],
];

const r = runs.c;
const e = runEvents.c;
const j = jobs.c;

const text = types.text();
const join2 = sql.declare('concat', [text, text], text);
const join5 = sql.declare('concat', [text, text, text, text, text], text);

/**
 * The lane of a job: what a host must serve to run it, as `<kind>:<id>@<version>` of its definition. Two definitions
 * can only share a lane by an unusual `:` or `@` in an ID; a claim still matches the exact definition.
 */
const lane = join5(
	sql.coalesce(json.text(j.definition, 'kind'), ''),
	':',
	sql.coalesce(json.text(j.definition, 'id'), ''),
	'@',
	sql.coalesce(json.text(j.definition, 'version'), ''),
);

/** Existing pending jobs keep the policy accepted by their run, including jobs waiting for repair. */
const policyhash = sql.aggregate(
	sql.select({ policyhash: r.policyhash }).from(runs).where(r.namespace.eq(j.namespace), r.id.eq(j.run)),
);

/** The leaf of a job written before revision 4: band 3 under its run's scope, with no activity suffix. */
const leaf = sql.aggregate(
	sql.select({ leaf: join2('band:3/', r.scope) }).from(runs).where(r.namespace.eq(j.namespace), r.id.eq(j.run)),
);

/** Creates the version table and records revision 1 when it is new, so the stored revision can be read. */
export const prepare: readonly (sql.Ddl | sql.Statement<unknown>)[] = [
	sql.createSchema(name),
	sql.createTable(versions),
	sql.insert(versions, { id: true, version: 1 }).onConflict({ action: 'nothing' }),
];

// Backfill each source separately. Joining the three tables would multiply bytes
// whenever the same run has both events and instructions.
function retained(table: typeof instructions | typeof events | typeof progress) {
	return sql.aggregate(
		sql.select({ bytes: sql.coalesce(fn.sum(table.c.bytes), 0) }).from(table)
			.where(table.c.namespace.eq(r.namespace), table.c.run.eq(r.id)),
	);
}

/** Creates or completes every table, index, function and trigger of {@link revision}, then records it. */
export const install: readonly (sql.Ddl | sql.Statement<unknown>)[] = [
	...tables.filter((table) => table !== versions).map((table) => sql.createTable(table)),
	...added.map(([table, column, options]) => sql.addColumn(table, column, options)),
	sql.update(runs, {
		instruction_count: sql.aggregate(
			sql.select({ count: fn.count() }).from(instructions)
				.where(instructions.c.namespace.eq(r.namespace), instructions.c.run.eq(r.id)),
		),
		history_bytes: sql.add(retained(instructions), sql.add(retained(events), retained(progress))),
	}),
	sql.update(runs, { chain_root: r.id }).where(r.chain_root.isNull()),
	sql.setNotNull(runs, 'chain_root'),
	...sql.replaceCheck(runs, 'runs_state_check', r.state.in(runStates)),
	// Acceptance time is not completion time. Give older terminal runs a fresh full retention window.
	sql.update(runs, { finished_at: fn.clockTimestamp() }).where(r.state.in(terminal), r.finished_at.isNull()),
	// One truthful baseline for each older run, not invented historical transitions.
	sql.insert(
		runEvents,
		sql.select({
			namespace: r.namespace,
			run: r.id,
			sequence: sql.value(1, types.long),
			kind: sql.value('baseline', runEvents.columns.kind.type),
			state: r.state,
			paused: r.paused,
			control_revision: r.control_revision,
			epoch: r.epoch,
		}).from(runs).where(
			sql.not(
				sql.exists(sql.select({ run: e.run }).from(runEvents).where(e.namespace.eq(r.namespace), e.run.eq(r.id))),
			),
		),
	),
	// Jobs that can still run need a lane and a leaf; ended jobs keep none. Older jobs keep the class `continue`, which
	// only orders them before new runs inside their own leaf.
	sql.update(jobs, { policyhash }).where(j.policyhash.isNull(), j.state.in(pending)),
	sql.update(jobs, { lane }).where(j.lane.isNull(), j.state.in(pending)),
	sql.update(jobs, { leaf }).where(j.leaf.isNull(), j.state.in(pending)),
	...tables.flatMap((table) => (table.constraints.indexes ?? []).map((index) => sql.createIndex(table, index))),
	...routines.map((routine) => routine.ddl),
	...triggers.flatMap((item) => trigger.create(item)),
	sql.update(versions, { version: revision }).where(versions.c.id),
];

/** The schema's columns as PostgreSQL reports them. */
const columns = sql.schema('information_schema').table('columns', {
	table_schema: sql.column(types.text()),
	table_name: sql.column(types.text()),
	column_name: sql.column(types.text()),
	data_type: sql.column(types.text()),
});

/** Every column of the installed workflow schema, for comparison with {@link expected}. */
export const installed: sql.Statement<{ table: string; column: string; type: string }> = sql.select({
	table: columns.c.table_name,
	column: columns.c.column_name,
	type: columns.c.data_type,
}).from(columns).where(columns.c.table_schema.eq(name));

/** `information_schema` names for the SQL types the tables use. */
const reported: Readonly<Record<string, string>> = {
	timestamptz: 'timestamp with time zone',
	bigserial: 'bigint',
	int4: 'integer',
	int2: 'smallint',
};

/** Every column this revision defines, as `table.column type`, which {@link installed} must contain. */
export const expected: ReadonlySet<string> = new Set(
	tables.flatMap((table) =>
		Object.entries(table.columns).map(([column, def]) =>
			`${table.name}.${column} ${reported[def.type.name] ?? def.type.name}`
		)
	),
);
