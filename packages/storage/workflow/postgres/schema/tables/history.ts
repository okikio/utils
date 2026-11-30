/**
 * Replay history and saved scope cleanup of a run.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { runs } from './runs.ts';
import { space } from './space.ts';

/** Replay history: one row per workflow instruction, keyed by its path in the run. */
export const instructions = space.table('instructions', {
	namespace: sql.column(types.text()),
	run: sql.column(types.uuid),
	path: sql.column(types.text()),
	fingerprint: sql.column(types.text()),
	type: sql.column(types.text()),
	job: sql.column(types.uuid).nullable(),
	child: sql.column(types.uuid).nullable(),
	due: sql.column(types.timestamptz).nullable(),
	discard: sql.column(types.boolean).default(false),
	outcome: sql.column(types.jsonb()).nullable(),
	bytes: sql.column(types.integer),
	/** The enclosing control step, so root instruction counts stay stable when controls add nested steps. */
	parent: sql.column(types.text()).nullable(),
	branches: sql.column(types.jsonb()).nullable(),
	/** A named event wait. Events can arrive before the wait and survive worker replacement. */
	event: sql.column(types.text()).nullable(),
	event_key: sql.column(types.text()).nullable(),
}, (c) => ({
	primaryKey: [c.namespace, c.run, c.path],
	foreignKeys: [{ columns: [c.namespace, c.run], references: runs, to: [runs.c.namespace, runs.c.id] }],
	indexes: [
		{ name: 'instructions_timers', on: [c.namespace, c.due], where: sql.and(c.outcome.isNull(), c.due.isNotNull()) },
		{ name: 'instructions_child', on: [c.namespace, c.child], where: c.outcome.isNull() },
		{ name: 'instructions_parent', on: [c.namespace, c.run, c.parent] },
		{
			name: 'instructions_event',
			on: [c.namespace, c.run, c.event, c.event_key],
			unique: true,
			where: c.event.isNotNull(),
		},
	],
}));

/**
 * Saved scope cleanup. It is separate from registration and survives process loss; `ordinal` keeps its order. Its
 * `scope` is a structured-concurrency scope inside one run, not the run's partition path.
 */
export const cleanups = space.table('cleanups', {
	namespace: sql.column(types.text()),
	run: sql.column(types.uuid),
	path: sql.column(types.text()),
	scope: sql.column(types.text()).nullable(),
	ordinal: sql.column(types.long).serial(),
	request: sql.column(types.jsonb()),
	state: sql.column(types.text()).default('pending'),
	job: sql.column(types.uuid).nullable(),
	child: sql.column(types.uuid).nullable(),
	outcome: sql.column(types.jsonb()).nullable(),
}, (c) => ({
	primaryKey: [c.namespace, c.run, c.path],
	foreignKeys: [{ columns: [c.namespace, c.run], references: runs, to: [runs.c.namespace, runs.c.id] }],
	indexes: [{ name: 'cleanups_pending', on: [c.namespace, c.run, c.state, c.ordinal] }],
}));
