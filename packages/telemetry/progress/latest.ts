/**
 * A telemetry sink that keeps only the latest progress snapshot per run and job.
 *
 * A job can report progress thousands of times. The store needs only the newest value, and it must stay small. This
 * sink keeps a byte budget per run. When a new snapshot does not fit, it drops the snapshot's `detail` first, then the
 * whole snapshot. While one write of a key is in flight, newer snapshots of that key replace each other, and only the
 * newest is written next.
 *
 * @module
 */
import type { Event, Reporter } from '../types.ts';
import type { LatestOptionsType, ProgressKeyType, SnapshotType } from './types.ts';

/** Name of the event that `report()` sends. */
export const REPORT_EVENT = 'progress.report';

/** The latest-snapshot sink. */
export interface LatestSinkType extends Reporter {
	/** Snapshots skipped because they did not fit in the run's byte budget, even without detail. */
	readonly dropped: number;
	/** Writes that rejected. A rejected write is not retried; the next snapshot of the key is written. */
	readonly failed: number;
	/** Wait until every pending write has settled. */
	flush(): Promise<void>;
	/** Release the byte accounting of a finished run. */
	forget(run: string): void;
}

/** Write state of one key. */
interface SlotType {
	readonly key: ProgressKeyType;
	/** Newest snapshot not yet written. */
	pending?: SnapshotType;
	/** Running write chain, when a write is in flight. */
	running?: Promise<void>;
}

const encoder = new TextEncoder();

/** UTF-8 size of one snapshot as JSON. */
function size(snapshot: SnapshotType): number {
	return encoder.encode(JSON.stringify(snapshot)).byteLength;
}

/**
 * Create a sink that keeps the latest snapshot per key under a byte budget per run.
 *
 * @throws {RangeError} When `bytesPerRun` is not a positive safe integer.
 */
export function latest(options: LatestOptionsType): LatestSinkType {
	if (typeof options?.write !== 'function') throw new TypeError('Progress latest sink needs a write function.');
	if (!Number.isSafeInteger(options.bytesPerRun) || options.bytesPerRun < 1) {
		throw new RangeError('Progress bytesPerRun must be a positive safe integer.');
	}
	/** Bytes of the stored snapshot of each job, per run. */
	const budgets = new Map<string, Map<string, number>>();
	const slots = new Map<string, SlotType>();
	let dropped = 0;
	let failed = 0;

	/** Fit a snapshot in the run's budget: whole, then without detail, else undefined. */
	function fit(run: string, job: string, snapshot: SnapshotType): SnapshotType | undefined {
		let jobs = budgets.get(run);
		if (jobs === undefined) budgets.set(run, jobs = new Map());
		let used = 0;
		for (const [name, bytes] of jobs) if (name !== job) used += bytes;
		for (const candidate of [snapshot, withoutDetail(snapshot)]) {
			const bytes = size(candidate);
			if (used + bytes <= options.bytesPerRun) {
				jobs.set(job, bytes);
				return candidate;
			}
		}
		return undefined;
	}

	/** Write pending snapshots of one slot until none is left. */
	async function drain(slot: SlotType): Promise<void> {
		while (slot.pending !== undefined) {
			const snapshot = slot.pending;
			delete slot.pending;
			try {
				await options.write(slot.key, snapshot);
			} catch {
				failed++;
			}
		}
		delete slot.running;
	}

	return {
		get dropped() {
			return dropped;
		},
		get failed() {
			return failed;
		},
		report(event: Event): void {
			if (event.name !== REPORT_EVENT) return;
			const fields = event.fields;
			if (typeof fields.run !== 'string' || typeof fields.done !== 'number') return;
			const job = typeof fields.job === 'string' ? fields.job : undefined;
			const snapshot: SnapshotType = {
				done: fields.done,
				...(typeof fields.total === 'number' ? { total: fields.total } : {}),
				...(typeof fields.stage === 'string' ? { stage: fields.stage } : {}),
				...(fields.detail === undefined ? {} : { detail: fields.detail }),
				at: event.at,
			};
			const fitted = fit(fields.run, job ?? '', snapshot);
			if (fitted === undefined) {
				dropped++;
				return;
			}
			const id = JSON.stringify([fields.run, job ?? null]);
			let slot = slots.get(id);
			if (slot === undefined) {
				slot = { key: Object.freeze({ run: fields.run, ...(job === undefined ? {} : { job }) }) };
				slots.set(id, slot);
			}
			slot.pending = fitted;
			slot.running ??= drain(slot);
		},
		async flush(): Promise<void> {
			while (true) {
				const running = [...slots.values()].flatMap((slot) => slot.running === undefined ? [] : [slot.running]);
				if (running.length === 0) return;
				await Promise.all(running);
			}
		},
		forget(run: string): void {
			budgets.delete(run);
			for (const [id, slot] of slots) {
				if (slot.key.run === run && slot.running === undefined) slots.delete(id);
			}
		},
	};
}

/** Copy a snapshot without its detail. */
function withoutDetail(snapshot: SnapshotType): SnapshotType {
	const { detail: _detail, ...rest } = snapshot;
	return rest;
}
