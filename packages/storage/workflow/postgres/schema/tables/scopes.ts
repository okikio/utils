/**
 * The fairness tree, the policy of each scope, and the shared limits that are not part of the tree.
 *
 * A run's `scope`, such as `acme/sales/emea`, names a tenant and every level above it. The fair claim walks a tree
 * whose first level is the priority band, so one scope has a node in each band it uses:
 *
 * ```text
 * nodes                         scopes (policy, the same in every band)
 * ''                  root      ''           the namespace
 * band:3              band
 * band:3/acme         ───────►  acme
 * band:3/acme/sales   ───────►  acme/sales
 * band:1/acme         ───────►  acme
 * ```
 *
 * A job waits at its `leaf` (see `jobs`), which is a `nodes` path. Ready and active counts are read from `jobs`, never
 * stored, so nothing can drift.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { space } from './space.ts';

/**
 * One row per node of the fairness tree: the root, each band, and every ancestor of a leaf. A row holds only stride
 * state, so a claim or an admission may create one with `INSERT ... ON CONFLICT DO NOTHING` at any time.
 *
 * `pass` and `apass` are the stride passes of jobs and of run activations; `vtime` is the pass of the child picked
 * last, so a node that was idle restarts there without saved credit.
 */
export const nodes = space.table('nodes', {
	namespace: sql.column(types.text()),
	path: sql.column(types.text()),
	parent: sql.column(types.text()).nullable(),
	depth: sql.column(types.smallint),
	pass: sql.column(types.long).default(0),
	apass: sql.column(types.long).default(0),
	vtime: sql.column(types.long).default(0),
}, (c) => ({
	primaryKey: [c.namespace, c.path],
	indexes: [{ name: 'nodes_pick', on: [c.namespace, c.parent, c.pass, c.path] }],
}));

/**
 * The policy of one scope path, such as `acme`, in every band. `''` is the namespace. A scope without a row has the
 * defaults: weight 1000 and no limits.
 *
 * - `weight` compares siblings only, in milli-units: 1000 is 1.0.
 * - `max_active`, `rate_milli` (starts per second times 1000), `burst`, `top_band` and `paused` are limits. Every limit
 *   on a path applies, so a child never exceeds its parent. `tat` is the GCRA theoretical arrival time of the rate.
 * - `top_band` is the first band the scope may use. The most restrictive value on a path wins; with none set, it is 3.
 * - `revision` grows with every policy change, so a control can check that it changes what it read.
 */
export const scopes = space.table('scopes', {
	namespace: sql.column(types.text()),
	path: sql.column(types.text()),
	weight: sql.column(types.integer).default(1000),
	max_active: sql.column(types.integer).nullable(),
	rate_milli: sql.column(types.integer).nullable(),
	burst: sql.column(types.integer).nullable(),
	tat: sql.column(types.timestamptz).nullable(),
	top_band: sql.column(types.smallint).nullable(),
	paused: sql.column(types.boolean).default(false),
	revision: sql.column(types.integer).default(0),
}, (c) => ({ primaryKey: [c.namespace, c.path] }));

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
