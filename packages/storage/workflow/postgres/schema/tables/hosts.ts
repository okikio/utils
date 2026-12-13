/**
 * The installed revision, executor hosts, their compute placement nodes and the capacity units of those nodes.
 *
 * @module
 */
import type { placement } from '@okikio/workflow';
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
 * and its generation. The unit becomes free when that claim ends and any external allocation has stopped.
 * A worker that starts external work must reserve its units before launch.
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
	allocation: sql.column(types.uuid).nullable(),
	generation: sql.column(types.integer).nullable(),
	since: sql.column(types.timestamptz).default(clock),
}, (c) => ({
	primaryKey: [c.namespace, c.owner, c.dimension, c.unit],
	checks: [c.unit.gte(0)],
	indexes: [
		{ name: 'capacity_since', on: [c.namespace, c.owner, c.dimension, c.since] },
		{ name: 'capacity_job', on: [c.namespace, c.job, c.generation], where: c.job.isNotNull() },
		{ name: 'capacity_allocation', on: [c.namespace, c.allocation], where: c.allocation.isNotNull() },
	],
}));

/**
 * Each ID names one external launch, even if the host is replaced or its run is pruned.
 * Keep the stop receipt so a delayed request cannot reserve the same attempt a second time.
 */
export const allocations = space.table('allocations', {
	namespace: sql.column(types.text()),
	id: sql.column(types.uuid),
	provider: sql.column(types.text()),
	run: sql.column(types.uuid),
	job: sql.column(types.uuid),
	generation: sql.column(types.integer),
	host: sql.column(types.text()),
	host_generation: sql.column(types.integer),
	owners: sql.column(types.jsonb<readonly placement.BoundaryType[]>()),
	created: sql.column(types.timestamptz).default(clock),
	stopped: sql.column(types.timestamptz).nullable(),
	evidence: sql.column(types.text()).nullable(),
}, (c) => ({
	primaryKey: [c.namespace, c.id],
	unique: [[c.namespace, c.job, c.generation]],
	indexes: [{ name: 'allocations_open', on: [c.namespace, c.id], where: c.stopped.isNull() }],
}));
