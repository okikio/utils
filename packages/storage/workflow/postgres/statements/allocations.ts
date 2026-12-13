/** Reserve compute units across claim loss and record the provider's final stop receipt. @module */
import * as sql from '@okikio/sql/postgres';
import type { Claim, placement } from '@okikio/workflow';
import { allocations, capacity } from '../schema/mod.ts';
import { slot } from './capacity.ts';
import { clock } from './shared.ts';

const a = allocations.c;
const c = capacity.c;

/** Reject a resize that would remove a reserved unit, including removal of the capacity limit. */
export function displaced(namespace: string, owner: string, total: number) {
	return sql.select({ id: c.allocation }).from(capacity).where(
		c.namespace.eq(namespace),
		c.owner.eq(owner),
		c.dimension.eq(slot),
		c.unit.gte(total),
		c.allocation.isNotNull(),
	).limit(1);
}

/** A claim already holds the job lock. Never wait for a unit locked by an admission that needs the job. */
export function units(namespace: string, claim: Pick<Claim, 'jobId' | 'generation'>) {
	return sql.select({ owner: c.owner }).from(capacity).where(
		c.namespace.eq(namespace),
		c.job.eq(claim.jobId),
		c.generation.eq(claim.generation),
		c.dimension.eq(slot),
		c.allocation.isNull(),
	).for({ skipLocked: true });
}

/** Look up a launch by attempt so a lost response cannot create a second launch. */
export function attempt(namespace: string, claim: Pick<Claim, 'jobId' | 'generation'>) {
	return sql.select({ id: a.id, provider: a.provider, stopped: a.stopped }).from(allocations).where(
		a.namespace.eq(namespace),
		a.job.eq(claim.jobId),
		a.generation.eq(claim.generation),
	).for({});
}

/** Save the original host and owners. Registration can change before the provider reports a stop. */
export function record(
	namespace: string,
	id: string,
	provider: string,
	claim: Pick<Claim, 'jobId' | 'generation' | 'hostId' | 'hostGeneration' | 'runId'>,
	owners: readonly placement.BoundaryType[],
) {
	return sql.insert(allocations, {
		namespace,
		id,
		provider,
		run: claim.runId,
		job: claim.jobId,
		generation: claim.generation,
		host: claim.hostId,
		host_generation: claim.hostGeneration,
		owners,
	});
}

/** Pin exactly the units that the guarded job holds. Session borrows still follow their claim. */
export function reserve(namespace: string, id: string, claim: Pick<Claim, 'jobId' | 'generation'>) {
	return sql.update(capacity, { allocation: id }).where(
		c.namespace.eq(namespace),
		c.job.eq(claim.jobId),
		c.generation.eq(claim.generation),
		c.dimension.eq(slot),
		c.allocation.isNull(),
	);
}

/** Page through reservations without loading payloads. Revisit earlier IDs on the next scan for concurrent starts. */
export function pending(namespace: string, limit: number, after?: string) {
	return sql.select({
		id: a.id,
		provider: a.provider,
		runId: a.run,
		jobId: a.job,
		generation: a.generation,
		hostId: a.host,
		hostGeneration: a.host_generation,
		owners: a.owners,
		created: a.created,
	}).from(allocations).where(
		a.namespace.eq(namespace),
		a.stopped.isNull(),
		...(after === undefined ? [] : [a.id.gt(after)]),
	).orderBy(a.id).limit(limit);
}

/** Serialize stop receipts on the immutable launch ID, never on a reusable host name or process ID. */
export function receipt(namespace: string, id: string) {
	return sql.select({ provider: a.provider, evidence: a.evidence }).from(allocations).where(
		a.namespace.eq(namespace),
		a.id.eq(id),
	).for({});
}

/** Save the final evidence in the same transaction that releases the units. */
export function stop(namespace: string, id: string, evidence: string) {
	return sql.update(allocations, { stopped: clock, evidence }).where(a.namespace.eq(namespace), a.id.eq(id));
}

/** A still-valid job holds its own place after the provider stops. */
export function release(namespace: string, id: string) {
	return sql.update(capacity, { allocation: null }).where(c.namespace.eq(namespace), c.allocation.eq(id));
}
