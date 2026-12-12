/**
 * Activity jobs, their attempts, business write receipts and progress reports.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { runs } from './runs.ts';
import { classes, clock, jobStates, space } from './space.ts';

/**
 * Activity jobs of a run, including finalizers. `generation` changes with every claim.
 *
 * The fairness columns say where a job waits in the scope tree and what it costs:
 *
 * - `leaf` is the tree node that holds the job, as `band:<n>/<run scope>[/<activity suffix>]`. Jobs written by an older
 *   revision get one from the migration; jobs that reached a terminal state before it keep none.
 * - `policyhash` copies the immutable run fingerprint so a ready-queue scan can filter before reading run rows.
 * - `lane` names what a host must serve to run it, such as `activity:fetch@1`.
 * - `class` puts work of started runs (`continue`) before the first work of new runs (`start`) inside one leaf.
 * - `demand` is the units the job holds while it runs, per dimension; `cost` is the charge a claim makes for it, and
 *   `charged` is what the live claim was charged, for the correction when it settles.
 * - `constraints` lists at most 4 shared limit keys, such as `host:example.com`.
 */
export const jobs = space.table('jobs', {
	namespace: sql.column(types.text()),
	id: sql.column(types.uuid),
	run: sql.column(types.uuid),
	path: sql.column(types.text()),
	definition: sql.column(types.jsonb()),
	input: sql.column(types.jsonb()),
	rules: sql.column(types.jsonb()),
	state: sql.column(types.text(jobStates)),
	finalizer: sql.column(types.boolean).default(false),
	generation: sql.column(types.integer).default(0),
	sequence: sql.column(types.integer).default(0),
	budget: sql.column(types.integer),
	host: sql.column(types.text()).nullable(),
	host_generation: sql.column(types.integer).nullable(),
	expires: sql.column(types.timestamptz).nullable(),
	deadline: sql.column(types.timestamptz).nullable(),
	available: sql.column(types.timestamptz).default(clock),
	outcome: sql.column(types.jsonb()).nullable(),
	location: sql.column(types.jsonb()).nullable(),
	affinity: sql.column(types.jsonb()).nullable(),
	leaf: sql.column(types.text()).nullable(),
	lane: sql.column(types.text()).nullable(),
	policyhash: sql.column(types.text()).nullable(),
	class: sql.column(types.text(classes)).default('continue'),
	demand: sql.column(types.jsonb<Readonly<Record<string, number>>>()).default({ slot: 1 }),
	cost: sql.column(types.integer).default(1),
	charged: sql.column(types.integer).nullable(),
	constraints: sql.column(types.jsonb<readonly string[]>()).default([]),
}, (c) => ({
	primaryKey: [c.namespace, c.id],
	unique: [[c.namespace, c.run, c.path]],
	checks: [c.state.in(jobStates)],
	foreignKeys: [{ columns: [c.namespace, c.run], references: runs, to: [runs.c.namespace, runs.c.id] }],
	indexes: [
		{ name: 'jobs_due', on: [c.namespace, c.state, c.available] },
		{ name: 'jobs_expiry', on: [c.namespace, c.expires], where: c.state.eq('claimed') },
		{ name: 'jobs_host', on: [c.namespace, c.host, c.host_generation, c.state] },
		// Ready leaves for a host's lanes, with the oldest head of each class.
		{
			name: 'jobs_leaf_ready',
			on: [c.namespace, c.leaf, c.lane, c.class, c.available, c.id],
			where: c.state.eq('ready'),
		},
		// Active counts of a subtree, read only for nodes with a `max_active`.
		{ name: 'jobs_leaf_claimed', on: [c.namespace, c.leaf], where: c.state.eq('claimed') },
		// Active counts of a shared constraint key.
		{ name: 'jobs_constraints_claimed', on: [c.constraints], method: 'gin', where: c.state.eq('claimed') },
	],
}));

/** One row per claim of a job. */
export const attempts = space.table('attempts', {
	namespace: sql.column(types.text()),
	job: sql.column(types.uuid),
	generation: sql.column(types.integer),
	sequence: sql.column(types.integer),
	state: sql.column(types.text()),
	outcome: sql.column(types.jsonb()).nullable(),
	started: sql.column(types.timestamptz).default(clock),
	ended: sql.column(types.timestamptz).nullable(),
}, (c) => ({
	primaryKey: [c.namespace, c.job, c.generation],
	foreignKeys: [{ columns: [c.namespace, c.job], references: jobs, to: [jobs.c.namespace, jobs.c.id] }],
}));

/** Business write receipts, saved in the same transaction as the write. */
export const receipts = space.table('receipts', {
	namespace: sql.column(types.text()),
	job: sql.column(types.uuid),
	key: sql.column(types.text()),
	contract: sql.column(types.text()),
	fingerprint: sql.column(types.text()),
	value: sql.column(types.jsonb()),
	created: sql.column(types.timestamptz).default(clock),
}, (c) => ({
	primaryKey: [c.namespace, c.job, c.key],
	foreignKeys: [{ columns: [c.namespace, c.job], references: jobs, to: [jobs.c.namespace, jobs.c.id] }],
}));

/** The latest progress report for each activity and declared effect. Older reports are replaced. */
export const progress = space.table('progress', {
	namespace: sql.column(types.text()),
	run: sql.column(types.uuid),
	job: sql.column(types.uuid),
	effect: sql.column(types.text()),
	generation: sql.column(types.integer),
	sequence: sql.column(types.integer),
	attempt: sql.column(types.integer),
	revision: sql.column(types.uuid),
	occurrence: sql.column(types.jsonb()),
	bytes: sql.column(types.integer),
	reported_at: sql.column(types.timestamptz).default(clock),
}, (c) => ({
	primaryKey: [c.namespace, c.run, c.job, c.effect],
	foreignKeys: [{ columns: [c.namespace, c.job], references: jobs, to: [jobs.c.namespace, jobs.c.id] }],
}));
