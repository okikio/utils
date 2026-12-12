/**
 * The installed revision, executor hosts, their compute placement nodes and the capacity units of those nodes.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { clock, space } from './space.ts';

/** One row that records the installed revision. */
export const version = space.table('version', {
	id: sql.column(types.boolean).default(true),
	version: sql.column(types.integer),
}, (c) => ({ primaryKey: [c.id], checks: [c.id] }));

/**
 * One executor lifetime per host ID. A replacement gets the next `generation`, so claims of the old lifetime fail.
 * `compute` is the host's ancestor path, locked root first by every guarded operation.
 */
export const hosts = space.table('hosts', {
	namespace: sql.column(types.text()),
	id: sql.column(types.text()),
	generation: sql.column(types.integer),
	definitions: sql.column(types.jsonb()),
	policy_hashes: sql.column(types.jsonb()).nullable(),
	engine: sql.column(types.text()),
	activations: sql.column(types.integer),
	activities: sql.column(types.integer),
	expires: sql.column(types.timestamptz),
	draining: sql.column(types.boolean).default(false),
	compute: sql.column(types.jsonb()).default([]),
	affinity: sql.column(types.jsonb()).default({}),
}, (c) => ({
	primaryKey: [c.namespace, c.id],
	indexes: [{ name: 'hosts_compute', on: [c.compute], method: 'gin' }],
}));

/** Saved compute placement nodes. A node's `generation` only grows; a replaced node fails older hosts. */
export const compute = space.table('compute', {
	namespace: sql.column(types.text()),
	id: sql.column(types.text()),
	generation: sql.column(types.long),
	value: sql.column(types.jsonb()),
}, (c) => ({ primaryKey: [c.namespace, c.id] }));

/**
 * One row per unit of capacity that an owner shares between hosts. Today the owner is a compute node and the
 * dimension is `slot`, with one row for each of the node's `capacity` slots. A claim holds a unit by writing its job
 * and the job's claim generation. The unit is free again as soon as that job is no longer claimed with that
 * generation, so settle, revoke, cancel and recovery never have to write here and a count cannot drift.
 *
 * Claims lock free units with `FOR UPDATE SKIP LOCKED`, so hosts under one node take different units at the same
 * time instead of waiting for one counter row. `since` is when the unit was last held (or created). A claim reads the
 * oldest units first: their jobs are the most likely to be done, so a claim seldom passes over units that are in use.
 */
export const capacity = space.table('capacity', {
	namespace: sql.column(types.text()),
	owner: sql.column(types.text()),
	dimension: sql.column(types.text()),
	unit: sql.column(types.integer),
	job: sql.column(types.uuid).nullable(),
	generation: sql.column(types.integer).nullable(),
	since: sql.column(types.timestamptz).default(clock),
}, (c) => ({
	primaryKey: [c.namespace, c.owner, c.dimension, c.unit],
	checks: [c.unit.gte(0)],
	indexes: [{ name: 'capacity_since', on: [c.namespace, c.owner, c.dimension, c.since] }],
}));
