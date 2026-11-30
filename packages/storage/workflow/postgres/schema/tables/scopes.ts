/**
 * The fairness tree and the shared limits that are not part of it.
 *
 * A run's `scope`, such as `acme/sales/emea`, names a tenant and every level above it. The fair claim walks a tree with
 * one row per node:
 *
 * ```text
 * ''                         the root: the namespace
 * band:3                     a priority band, the first level under the root
 * band:3/acme                scope segment 1
 * band:3/acme/sales          scope segment 2
 * ```
 *
 * A job waits at its `leaf` (see `jobs`). Ready and active counts are read from `jobs`, never stored here, so nothing
 * can drift. A node row holds only policy and the stride state of section 4.2 of the scheduling plan.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { space } from './space.ts';

/**
 * One row per node of the fairness tree, including the root, the bands and every ancestor of a leaf. A node without
 * policy has the defaults, so a claim may create one with `INSERT ... ON CONFLICT DO NOTHING` at any time.
 *
 * - `weight` compares siblings only, in milli-units: 1000 is 1.0.
 * - `max_active`, `rate_milli` (starts per second times 1000), `burst` and `top_band` are limits; every limit on a
 *   path applies, so a child never exceeds its parent. `tat` is the GCRA theoretical arrival time of the rate.
 * - `pass` and `apass` are the stride passes of jobs and run activations; `vtime` is the pass of the child picked last,
 *   so a node that was idle restarts there without saved credit.
 * - `revision` grows with every policy change, so a control can check that it changes what it read.
 */
export const scopes = space.table('scopes', {
	namespace: sql.column(types.text()),
	path: sql.column(types.text()),
	parent: sql.column(types.text()).nullable(),
	depth: sql.column(types.smallint),
	weight: sql.column(types.integer).default(1000),
	max_active: sql.column(types.integer).nullable(),
	rate_milli: sql.column(types.integer).nullable(),
	burst: sql.column(types.integer).nullable(),
	tat: sql.column(types.timestamptz).nullable(),
	top_band: sql.column(types.smallint).nullable(),
	paused: sql.column(types.boolean).default(false),
	pass: sql.column(types.long).default(0),
	apass: sql.column(types.long).default(0),
	vtime: sql.column(types.long).default(0),
	revision: sql.column(types.integer).default(0),
}, (c) => ({
	primaryKey: [c.namespace, c.path],
	indexes: [{ name: 'scopes_pick', on: [c.namespace, c.parent, c.pass, c.path] }],
}));

/**
 * Shared limits that are not tenants, such as one target host or one proxy pool. A job names at most 4 keys in
 * `jobs.constraints`. A key without a row has no limit.
 */
export const constraints = space.table('constraints', {
	namespace: sql.column(types.text()),
	key: sql.column(types.text()),
	max_active: sql.column(types.integer).nullable(),
	rate_milli: sql.column(types.integer).nullable(),
	burst: sql.column(types.integer).nullable(),
	tat: sql.column(types.timestamptz).nullable(),
	paused: sql.column(types.boolean).default(false),
	revision: sql.column(types.integer).default(0),
}, (c) => ({ primaryKey: [c.namespace, c.key] }));
