/**
 * What operators read and change outside one run: claim aggregates per scope and the audit of controls.
 *
 * ```text
 * dispatches   one row per scope prefix and minute: jobs claimed, cost, and wait (sum and max)
 * changes      one row per operator control on a scope, key, host or a set of runs
 * ```
 *
 * A fair claim adds to `dispatches` once per touched scope at the end of its batch. Rows older than 14 days are
 * deleted by `prune`. A control on one run still writes `audit`, which belongs to that run.
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { types } from '@okikio/sql/postgres';
import { clock, space } from './space.ts';

/**
 * Claim aggregates of one scope prefix in one minute. `scope` has at most 3 segments; `''` is the namespace, so its
 * rows count every claim. Waits are in nanoseconds, from a job's `available` time to its claim.
 *
 * Each batch writes one of 16 `shard` rows, chosen at random, so claims on many hosts do not wait for one row lock
 * until they commit. Readers add the shards of a minute together.
 */
export const dispatches = space.table('dispatches', {
	namespace: sql.column(types.text()),
	scope: sql.column(types.text()),
	minute: sql.column(types.timestamptz),
	shard: sql.column(types.smallint),
	dispatched: sql.column(types.long).default(0),
	cost: sql.column(types.long).default(0),
	wait_ns_sum: sql.column(types.long).default(0),
	wait_ns_max: sql.column(types.long).default(0),
}, (c) => ({
	primaryKey: [c.namespace, c.scope, c.minute, c.shard],
	indexes: [{ name: 'dispatches_minute', on: [c.namespace, c.minute] }],
}));

/** Kinds of operator controls that `changes` records. */
export const changeKinds = ['scope', 'constraint', 'host', 'runs', 'job'] as const;

/**
 * The audit of operator controls that are not tied to one run: a scope or key policy, a drained host, a bulk cancel
 * or a promoted job. `target` names what changed; `detail` keeps the values the control wrote, without payloads.
 */
export const changes = space.table('changes', {
	namespace: sql.column(types.text()),
	id: sql.column(types.uuid),
	kind: sql.column(types.text(changeKinds)),
	target: sql.column(types.text()),
	action: sql.column(types.text()),
	actor: sql.column(types.text()),
	reason: sql.column(types.text()),
	detail: sql.column(types.jsonb()).default({}),
	created: sql.column(types.timestamptz).default(clock),
}, (c) => ({
	primaryKey: [c.namespace, c.id],
	indexes: [{ name: 'changes_target', on: [c.namespace, c.kind, c.target, c.created] }],
}));
