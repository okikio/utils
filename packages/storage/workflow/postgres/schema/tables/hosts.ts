/**
 * The installed revision, executor hosts and their compute placement nodes.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { space } from './space.ts';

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
