/**
 * One claim pass of a worker: a workflow activation, then activities, then finalizers. Activities and finalizers
 * are taken in batches when the store supports `takeBatch()`, so a worker with many free slots fills them in one
 * transaction.
 * @module
 */
import { ExecutionError } from '../execution.ts';
import type { ActivationType, ExecutionStore, HostType, IdentityType, JobType } from '../execution.ts';

/** Most jobs one claim transaction takes. */
export const MaximumBatch = 16;

/** Which slot a launched attempt uses. */
export type SlotType = 'activation' | 'activity' | 'finalizer';

/** What a claim pass needs from the worker. */
export interface ClaimSourceType {
	readonly policyHashes?: readonly string[];
	readonly store: ExecutionStore;
	readonly host: HostType;
	readonly capacity: { readonly activations: number; readonly activities: number; readonly finalizers: number };
	readonly workflows: readonly IdentityType[];
	/** Each group shares one admission limit. Local definitions use the worker's free slots. */
	readonly providers: readonly {
		readonly definitions: readonly IdentityType[];
		room(cleanup: boolean): number;
	}[];
	/** Rotate the first provider when the worker has fewer slots than eligible providers. */
	readonly next: { activity: number; finalizer: number };
	/** Attempts in progress in one slot kind. */
	active(slot: SlotType): number;
	/** False once the worker drains. */
	running(): boolean;
	startActivation(activation: ActivationType): void;
	startJob(job: JobType, slot: 'activity' | 'finalizer'): void;
}

/** The result of one claim pass. */
export interface PassType {
	/** A second scan may fill more slots immediately. */
	readonly rescan: boolean;
	/** Other claims held a shared node's free capacity; retry soon instead of waiting for a notice. */
	readonly busy: boolean;
}

/**
 * Take up to `limit` jobs, in one transaction when the store can. A batch does not queue behind another host's
 * batch for a shared node's free capacity: it returns `busy` and the loop retries after a short pause.
 */
async function take(
	store: ExecutionStore,
	host: HostType,
	definitions: readonly IdentityType[],
	finalizer: boolean,
	limit: number,
): Promise<readonly JobType[] | 'busy'> {
	if (limit > 1 && store.takeBatch !== undefined) {
		try {
			return await store.takeBatch(host, definitions, { limit, finalizer, wait: false });
		} catch (error) {
			if (error instanceof ExecutionError && error.code === 'capacity_busy') return 'busy';
			throw error;
		}
	}
	const job = await store.take(host, definitions, finalizer);
	return job === undefined ? [] : [job];
}

/** Run one claim pass. */
export async function claim(source: ClaimSourceType): Promise<PassType> {
	let rescan = false;
	let busy = false;
	if (source.running() && source.active('activation') < source.capacity.activations) {
		const activation = await source.store.activate(source.host, source.workflows);
		if (activation !== undefined) {
			source.startActivation(activation);
			// Activities and finalizers get a turn below. Once the last activation
			// slot is full, scanning those lanes twice buys nothing. Completion
			// wakes the worker even if it happens before this pass returns.
			rescan = source.active('activation') < source.capacity.activations;
		}
	}
	for (const slot of ['activity', 'finalizer'] as const) {
		if (!source.running()) break;
		const cleanup = slot === 'finalizer';
		let free = Math.min(
			MaximumBatch,
			(cleanup ? source.capacity.finalizers : source.capacity.activities) - source.active(slot),
		);
		const first = source.next[slot];
		for (let offset = 0; offset < source.providers.length && free > 0 && source.running(); offset++) {
			const index = (first + offset) % source.providers.length;
			const provider = source.providers[index]!;
			const limit = Math.min(free, provider.room(cleanup));
			if (limit < 1) continue;
			const taken = await take(source.store, source.host, provider.definitions, cleanup, limit);
			if (taken === 'busy') {
				busy = true;
				continue;
			}
			// Even if shutdown began during the read, every committed job must enter the owned attempt lifecycle.
			for (const job of taken) source.startJob(job, slot);
			if (taken.length > 0) {
				source.next[slot] = (index + 1) % source.providers.length;
				// One batch may stop at the provider limit or MaximumBatch.
				rescan = true;
			}
			free -= taken.length;
		}
	}
	return { rescan, busy };
}

/** Milliseconds until the store expects work for the slots that have room, or undefined. */
export async function due(source: ClaimSourceType): Promise<number | undefined> {
	const eligible = (cleanup: boolean) =>
		source.providers.flatMap((provider) => provider.room(cleanup) > 0 ? provider.definitions : []);
	const open = (slot: SlotType, capacity: number) => source.running() && source.active(slot) < capacity;
	return await source.store.next?.({
		...(source.policyHashes === undefined ? {} : { policyHashes: source.policyHashes }),
		workflows: open('activation', source.capacity.activations) ? source.workflows : [],
		activities: open('activity', source.capacity.activities) ? eligible(false) : [],
		finalizers: open('finalizer', source.capacity.finalizers) ? eligible(true) : [],
	});
}
