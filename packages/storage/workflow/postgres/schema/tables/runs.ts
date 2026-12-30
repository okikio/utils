/**
 * Runs of workflows and activities, their operational history, operator decisions and delivered events.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { clock, eventKinds, runStates, space, terminal } from './space.ts';

/**
 * Runs of workflows and activities. A run's `family` is its root; a family is retained and pruned as one unit.
 * Triggers keep `updated_at`, `finished_at` and `chain_root` and write `run_events`; the adapter never sets them.
 *
 * `scope` is the run's partition path, such as `acme/sales/emea`. It is part of the dedupe key. `priority` is the
 * requested band, 1 to 5, saved at first admission; it is not part of the dedupe key.
 */
export const runs = space.table('runs', {
	namespace: sql.column(types.text()),
	id: sql.column(types.uuid),
	scope: sql.column(types.text()),
	key: sql.column(types.text()),
	kind: sql.column(types.text(['activity', 'workflow'] as const)),
	definition: sql.column(types.text()),
	version: sql.column(types.text()),
	input: sql.column(types.jsonb()),
	fingerprint: sql.column(types.text()),
	policy: sql.column(types.jsonb()),
	policyhash: sql.column(types.text()),
	state: sql.column(types.text(runStates)),
	/** All instruction paths, including nested commands. The replay rows own the contents. */
	instruction_count: sql.column(types.integer).default(0),
	/** Retained bytes for instructions, events and the latest progress reports. */
	history_bytes: sql.column(types.integer).default(0),
	epoch: sql.column(types.integer).default(1),
	generation: sql.column(types.integer).default(0),
	host: sql.column(types.text()).nullable(),
	host_generation: sql.column(types.integer).nullable(),
	expires: sql.column(types.timestamptz).nullable(),
	outcome: sql.column(types.jsonb()).nullable(),
	reason: sql.column(types.text()).nullable(),
	family: sql.column(types.uuid),
	parent: sql.column(types.uuid).nullable(),
	cancellation: sql.column(types.text()).nullable(),
	reservation: sql.column(types.jsonb()),
	successors: sql.column(types.integer).default(0),
	children: sql.column(types.integer).default(0),
	created: sql.column(types.timestamptz).default(clock),
	/** Optional diagnostic context. Rows from older workers have none. */
	trace: sql.column(types.jsonb()).nullable(),
	paused: sql.column(types.boolean).default(false),
	control_revision: sql.column(types.integer).default(0),
	updated_at: sql.column(types.timestamptz).default(clock),
	/** Set by a trigger when the run reaches a terminal state; retention counts from here. */
	finished_at: sql.column(types.timestamptz).nullable(),
	/** The first run of a continuation chain. The insert trigger fills it with the run's own ID when it is omitted. */
	chain_root: sql.column(types.uuid).filled(),
	chain_index: sql.column(types.integer).default(0),
	continued_to: sql.column(types.uuid).nullable(),
	continuation: sql.column(types.jsonb()).nullable(),
	location: sql.column(types.jsonb()).nullable(),
	/** Requested priority band, 1 (first) to 5 (last). Runs from older revisions read as band 3. */
	priority: sql.column(types.smallint).default(3),
	/** A transaction keeps its answer until this row is pruned, including across partial retention passes. */
	request_hash: sql.column(types.text()).nullable(),
	request_result: sql.column(types.jsonb()).nullable(),
}, (c) => ({
	primaryKey: [c.namespace, c.id],
	unique: [[c.namespace, c.scope, c.kind, c.definition, c.key]],
	checks: [c.kind.in(['activity', 'workflow']), c.state.in(runStates)],
	indexes: [
		{
			name: 'runs_request',
			on: [c.namespace, c.scope, c.key],
			unique: true,
			where: c.request_hash.isNotNull(),
		},
		{ name: 'runs_ready', on: [c.namespace, c.state, c.created] },
		{ name: 'runs_expiry', on: [c.namespace, c.expires], where: c.state.eq('advancing') },
		{ name: 'runs_family', on: [c.namespace, c.family, c.state] },
		{ name: 'runs_parent', on: [c.namespace, c.parent] },
		{
			name: 'runs_finished',
			on: [c.namespace, c.finished_at, c.id],
			where: sql.and(c.id.eq(c.family), c.state.in(terminal)),
		},
	],
}));

/** Operator decisions, each recorded in run history by a trigger. */
export const audit = space.table('audit', {
	namespace: sql.column(types.text()),
	id: sql.column(types.uuid),
	run: sql.column(types.uuid),
	epoch: sql.column(types.integer),
	actor: sql.column(types.text()),
	reason: sql.column(types.text()),
	action: sql.column(types.text()),
	created: sql.column(types.timestamptz).default(clock),
}, (c) => ({
	primaryKey: [c.namespace, c.id],
	foreignKeys: [{ columns: [c.namespace, c.run], references: runs, to: [runs.c.namespace, runs.c.id] }],
}));

/** Named events delivered to a run, kept until the run consumes them. */
export const events = space.table('events', {
	namespace: sql.column(types.text()),
	run: sql.column(types.uuid),
	event: sql.column(types.text()),
	key: sql.column(types.text()),
	value: sql.column(types.jsonb()),
	fingerprint: sql.column(types.text()),
	bytes: sql.column(types.integer),
	created: sql.column(types.timestamptz).default(clock),
}, (c) => ({
	primaryKey: [c.namespace, c.run, c.event, c.key],
	foreignKeys: [{ columns: [c.namespace, c.run], references: runs, to: [runs.c.namespace, runs.c.id] }],
}));

/**
 * Operational history, written only by triggers. It has its own retention and does not copy replay inputs, outcomes
 * or progress payloads. `sequence` counts from 1 for each run.
 */
export const runEvents = space.table('run_events', {
	namespace: sql.column(types.text()),
	run: sql.column(types.uuid),
	sequence: sql.column(types.long),
	recorded_at: sql.column(types.timestamptz).default(clock),
	kind: sql.column(types.text(eventKinds)),
	job_id: sql.column(types.uuid).nullable(),
	prior_state: sql.column(types.text()).nullable(),
	state: sql.column(types.text()),
	paused: sql.column(types.boolean),
	control_revision: sql.column(types.integer),
	epoch: sql.column(types.integer),
	action: sql.column(types.text()).nullable(),
	actor: sql.column(types.text()).nullable(),
	reason: sql.column(types.text()).nullable(),
}, (c) => ({
	primaryKey: [c.namespace, c.run, c.sequence],
	checks: [c.kind.in(eventKinds)],
	foreignKeys: [{ columns: [c.namespace, c.run], references: runs, to: [runs.c.namespace, runs.c.id] }],
}));
