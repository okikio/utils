/**
 * One claim pass of a worker: a workflow activation, then activities, then finalizers. Activities and finalizers
 * are taken in batches when the store supports `takeBatch()`, so a worker with many free slots fills them in one
 * transaction.
 * @module
 */
import type { ActivationType, ExecutionStore, HostType, IdentityType, JobType } from '../execution.ts';

/** Most jobs one claim transaction takes. */
export const MaximumBatch = 16;

/** Which slot a launched attempt uses. */
export type SlotType = 'activation' | 'activity' | 'finalizer';

/** What a claim pass needs from the worker. */
export interface ClaimSourceType {
	readonly store: ExecutionStore;
	readonly host: HostType;
	readonly capacity: { readonly activations: number; readonly activities: number; readonly finalizers: number };
	readonly workflows: readonly IdentityType[];
	/** Definitions with room now. `cleanup` selects finalizer room. */
	eligible(cleanup: boolean): readonly IdentityType[];
	/** Most jobs remote providers can still admit for these definitions; Infinity with no remote provider. */
	room(cleanup: boolean): number;
	/** Attempts in progress in one slot kind. */
	active(slot: SlotType): number;
	/** False once the worker drains. */
	running(): boolean;
	startActivation(activation: ActivationType): void;
	startJob(job: JobType, slot: 'activity' | 'finalizer'): void;
}

/** Take up to `limit` jobs, in one transaction when the store can. */
async function take(
	store: ExecutionStore,
	host: HostType,
	definitions: readonly IdentityType[],
	finalizer: boolean,
	limit: number,
): Promise<readonly JobType[]> {
	if (limit > 1 && store.takeBatch !== undefined) return await store.takeBatch(host, definitions, { limit, finalizer });
	const job = await store.take(host, definitions, finalizer);
	return job === undefined ? [] : [job];
}

/** Run one claim pass and return how many attempts it started. */
export async function claim(source: ClaimSourceType): Promise<number> {
	let started = 0;
	if (source.running() && source.active('activation') < source.capacity.activations) {
		const activation = await source.store.activate(source.host, source.workflows);
		if (activation !== undefined) {
			source.startActivation(activation);
			started++;
		}
	}
	for (const slot of ['activity', 'finalizer'] as const) {
		if (!source.running()) break;
		const cleanup = slot === 'finalizer';
		const free = (cleanup ? source.capacity.finalizers : source.capacity.activities) - source.active(slot);
		const limit = Math.min(free, MaximumBatch, source.room(cleanup));
		if (limit < 1) continue;
		for (const job of await take(source.store, source.host, source.eligible(cleanup), cleanup, limit)) {
			source.startJob(job, slot);
			started++;
		}
	}
	return started;
}

/** Milliseconds until the store expects work for the slots that have room, or undefined. */
export async function due(source: ClaimSourceType): Promise<number | undefined> {
	const open = (slot: SlotType, capacity: number) => source.running() && source.active(slot) < capacity;
	return await source.store.next?.({
		workflows: open('activation', source.capacity.activations) ? source.workflows : [],
		activities: open('activity', source.capacity.activities) ? source.eligible(false) : [],
		finalizers: open('finalizer', source.capacity.finalizers) ? source.eligible(true) : [],
	});
}
