/**
 * Statements of `explain`: the reads that tell an operator why one job is or is not claimed now. Each read matches a
 * test the claim makes, so the answer and the claim agree.
 *
 * ```text
 * job(run, job)           the job, its run's scope, priority and pause, and the database time
 * servers(definition, policyHash)     live hosts that are not draining and serve the job's definition, with their free slots
 * ahead(job)              ready, due jobs that the same leaf takes before this one
 * ```
 *
 * @module
 */
import * as sql from '@okikio/sql/postgres';
import { json, types } from '@okikio/sql/postgres';
import { hosts, jobs, runs } from '../schema/mod.ts';
import { clock } from './shared.ts';
import type { Temporal } from '@okikio/duration/temporal';

const j = jobs.c;
const r = runs.c;
const h = hosts.c;

/** One job of one run, with the run fields the claim reads. */
export function job(namespace: string, run: string, id: string) {
	return sql.select({
		id: j.id,
		state: j.state,
		finalizer: j.finalizer,
		definition: j.definition,
		available: j.available,
		expires: j.expires,
		host: j.host,
		leaf: j.leaf,
		class: j.class,
		cost: j.cost,
		location: j.location,
		constraints: j.constraints,
		policyHash: r.policyhash,
		scope: r.scope,
		priority: r.priority,
		paused: r.paused,
		run_state: r.state,
		now: clock,
	}).from(jobs).join(runs, sql.and(r.namespace.eq(j.namespace), r.id.eq(j.run))).where(
		j.namespace.eq(namespace),
		j.run.eq(run),
		j.id.eq(id),
	);
}

/**
 * Up to 100 live hosts that serve this definition and policy. Ignore draining hosts before counting free slots.
 */
export function servers(namespace: string, definition: unknown, policyHash: string) {
	const active = sql.aggregate(
		sql.select({ count: sql.fn.count() }).from(jobs).where(
			j.namespace.eq(h.namespace),
			j.host.eq(h.id),
			j.host_generation.eq(h.generation),
			j.state.eq('claimed'),
			j.expires.gt(clock),
		),
	);
	return sql.select({ id: h.id, compute: h.compute, slots: h.activities, active }).from(hosts).where(
		h.namespace.eq(namespace),
		h.expires.gt(clock),
		sql.not(h.draining),
		sql.or(h.policy_hashes.isNull(), json.contains(h.policy_hashes, sql.value([policyHash], types.jsonb()))),
		json.contains(h.definitions, sql.value([definition], types.jsonb())),
	).orderBy(h.id).limit(100);
}

/** Ready, due jobs in the same leaf that the claim takes first: `continue` before `start`, then oldest first. */
export function ahead(
	namespace: string,
	target: {
		readonly id: string;
		readonly leaf: string;
		readonly class: 'start' | 'continue';
		readonly available: Temporal.Instant;
	},
) {
	return sql.select({ count: sql.fn.count() }).from(jobs).where(
		j.namespace.eq(namespace),
		j.leaf.eq(target.leaf),
		j.state.eq('ready'),
		j.available.lte(clock),
		sql.or(
			j.class.lt(target.class),
			sql.and(
				j.class.eq(target.class),
				sql.or(j.available.lt(target.available), sql.and(j.available.eq(target.available), j.id.lt(target.id))),
			),
		),
	);
}
