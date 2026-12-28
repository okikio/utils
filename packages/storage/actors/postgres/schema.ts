/** Actor heads and retained messages live in one PostgreSQL schema. @module */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { json } from '@okikio/workflow/actors/store';

const space = sql.schema('utils_actors');
/** Upper bound on pending messages admitted for one actor. */
export const MaximumPending = 256;
/** Schema revision expected by this implementation. */
export const revision = 4;

const version = space.table('version', {
	id: sql.column(types.boolean).default(true),
	revision: sql.column(types.integer),
}, (c) => ({ primaryKey: [c.id], checks: [c.id] }));

/**
 * One lock per actor protects both admission order and commit authority.
 * ready is an epoch millisecond eligibility time. While leased it holds the expiry.
 */
export const actors = space.table('actors', {
	scope: sql.column(types.text()),
	kind: sql.column(types.text()),
	id: sql.column(types.text()),
	version: sql.column(types.text()),
	state: sql.column(types.jsonb(json)),
	head: sql.column(types.integer).default(1),
	next: sql.column(types.integer).default(1),
	generation: sql.column(types.long).default(0),
	ready: sql.column(types.long).nullable(),
	blocked: sql.column(types.boolean).default(false),
	alarm_at: sql.column(types.long).nullable(),
	alarm_input: sql.column(types.jsonb(json)).nullable(),
	alarm_generation: sql.column(types.integer).nullable(),
}, (c) => ({
	primaryKey: [c.scope, c.kind, c.id],
	checks: [
		c.head.gte(1),
		c.head.lte(c.next),
		c.generation.gte(0),
		c.ready.isNotNull().eq(sql.and(c.head.lt(c.next), c.blocked.eq(false))),
	],
	indexes: [{ name: 'actors_ready', on: [c.scope, c.kind, c.version, c.ready, c.id], where: c.ready.isNotNull() }],
}));

const statuses = ['pending', 'committed', 'blocked'] as const;

/** The immutable admission identity and durable reply of each command. */
export const messages = space.table('messages', {
	scope: sql.column(types.text()),
	kind: sql.column(types.text()),
	id: sql.column(types.text()),
	sequence: sql.column(types.integer),
	key: sql.column(types.text()),
	fingerprint: sql.column(types.text()),
	input: sql.column(types.jsonb(json)),
	status: sql.column(types.text(statuses)),
	reply: sql.column(types.jsonb(json)).nullable(),
	expired: sql.column(types.boolean).default(false),
	skipped: sql.column(types.boolean).default(false),
}, (c) => ({
	primaryKey: [c.scope, c.kind, c.id, c.sequence],
	unique: [[c.scope, c.kind, c.id, c.key]],
	foreignKeys: [{
		columns: [c.scope, c.kind, c.id],
		references: actors,
		to: [actors.c.scope, actors.c.kind, actors.c.id],
	}],
	checks: [
		c.sequence.gte(1),
		c.status.in(statuses),
		// JSON null is a valid committed reply, so the status owns presence.
		sql.or(c.status.eq('committed'), c.reply.isNull()),
	],
}));

/** One operator decision for an exact blocked head and claim generation. */
export const repairs = space.table('repairs', {
	scope: sql.column(types.text()),
	kind: sql.column(types.text()),
	id: sql.column(types.text()),
	sequence: sql.column(types.integer),
	generation: sql.column(types.long),
	action: sql.column(types.text(['retry', 'skip'] as const)),
	operator: sql.column(types.text()),
	reason: sql.column(types.text()),
	at: sql.column(types.long),
}, (c) => ({
	primaryKey: [c.scope, c.kind, c.id, c.sequence, c.generation],
	foreignKeys: [{
		columns: [c.scope, c.kind, c.id, c.sequence],
		references: messages,
		to: [messages.c.scope, messages.c.kind, messages.c.id, messages.c.sequence],
	}],
}));

/** Serialize explicit installs across processes and fail closed on a different revision. */
export const migrationLock: sql.Statement<{ locked: undefined }> = sql.select({
	locked: sql.declare('pg_advisory_xact_lock', [types.bigint], types.empty)(776161007n),
});
/** Check whether the actor schema has already been installed. */
export const installed: sql.Statement<{ present: boolean }> = sql.select({
	present: sql.fn.tableExists('utils_actors', 'version'),
});
/** Check for the schema objects required to use the actor store. */
export const complete: sql.Statement<{ present: boolean }> = sql.select({
	present: sql.and(sql.fn.tableExists('utils_actors', 'actors'), sql.fn.tableExists('utils_actors', 'messages')),
});
/** Confirm the repair audit table for the current revision. */
export const auditable: sql.Statement<{ present: boolean }> = sql.select({
	present: sql.fn.tableExists('utils_actors', 'repairs'),
});
/** Read the schema revision recorded in the database. */
export const stored: sql.Statement<{ revision: number }> = sql.select({ revision: version.c.revision }).from(version)
	.where(version.c.id);
const alarmIndex = sql.createIndex(actors, {
	name: 'actors_alarm',
	on: [actors.c.scope, actors.c.kind, actors.c.version, actors.c.alarm_at, actors.c.id],
	where: sql.and(actors.c.alarm_at.isNotNull(), sql.not(actors.c.blocked)),
});
/** Statements to initialize a new actor store in dependency order. */
export const install: readonly (sql.Ddl | sql.Statement<unknown>)[] = [
	sql.createSchema('utils_actors'),
	sql.createTable(version),
	sql.insert(version, { revision }).onConflict({ action: 'nothing' }),
	...sql.tableStatements(actors),
	...sql.tableStatements(messages),
	alarmIndex,
	...sql.tableStatements(repairs),
];

/** Adding nullable columns preserves every revision-one command, receipt and current lease. */
export const upgrade: readonly (sql.Ddl | sql.Statement<unknown>)[] = [
	sql.addColumn(actors, 'alarm_at'),
	sql.addColumn(actors, 'alarm_input'),
	sql.addColumn(actors, 'alarm_generation'),
	alarmIndex,
];

/** Existing replies remain readable after the retention and repair migration. */
export const maintenance: readonly (sql.Ddl | sql.Statement<unknown>)[] = [
	sql.addColumn(messages, 'expired'),
	sql.addColumn(messages, 'skipped'),
	...sql.tableStatements(repairs),
];

/** Replace only the two former lifetime bounds. Existing keys, leases and repair rows remain in place. */
export async function widen(tx: sql.Executor): Promise<void> {
	// These names came from the original PostgreSQL DDL. A missing constraint indicates an unexpected schema.
	const execute = (strings: TemplateStringsArray) => tx.run({ text: strings[0]!, strings, values: [] });
	await execute`ALTER TABLE utils_actors.actors DROP CONSTRAINT actors_next_check`;
	await execute`ALTER TABLE utils_actors.messages DROP CONSTRAINT messages_sequence_check, ADD CHECK (sequence >= 1)`;
	await sql.execute(tx, sql.update(version, { revision }).where(version.c.id));
}
