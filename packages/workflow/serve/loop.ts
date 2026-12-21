/**
 * The claim loop. It scans when notified or when the store says work is due, and otherwise waits at most
 * `pollIntervalMs`. Renewal and recovery run on their own timers (see renewal.ts and recovery.ts).
 * @module
 */
import { pause } from '../client.ts';
import type { Wake } from '../wake.ts';
import type { PassType } from './claims.ts';

/** Pause before retrying a pass that found a shared node's free capacity held by other claims: 5 to 25 ms, spread so hosts interleave. */
export function busyDelay(): number {
	return 5 + Math.random() * 20;
}

/** Consecutive failed scans before the worker stops claiming and drains. */
export const MaximumScanErrors = 12;

/** What the loop needs. */
export interface LoopType {
	readonly changes: Wake;
	readonly signal: AbortSignal;
	readonly pollIntervalMs: number;
	/** One claim pass. */
	claim(): Promise<PassType>;
	/** Milliseconds until queued work is due for the slots with room. */
	due(): Promise<number | undefined>;
	/**
	 * Ask recovery to run, and return the milliseconds until it may. When the store reports work due now (0) but the
	 * pass started nothing, that work is an expired claim or wait for recovery to handle, so the loop waits this long
	 * instead of scanning again at once. Rows that recovery changes send store notices that wake the loop.
	 */
	recoveryDelay(): number;
	/** Called after each successful scan. */
	succeeded(): void;
	/** Called after each failed scan with the count of failures in a row. */
	failed(error: unknown, consecutive: number): void;
}

/**
 * Scan until `signal` aborts. Rejects with the last error after `MaximumScanErrors` failed scans in a row. A pass that
 * started work scans again at once, because more work may be ready.
 */
export async function loop(input: LoopType): Promise<void> {
	let errors = 0;
	while (!input.signal.aborted) {
		const version = input.changes.version;
		let delay = 0;
		try {
			const pass = await input.claim();
			if (pass.started === 0) {
				if (pass.busy) delay = busyDelay();
				else {
					// Only ask for the next deadline when it can change how long this pass waits.
					const due = await input.due();
					delay = Math.min(input.pollIntervalMs, due === 0 ? input.recoveryDelay() : due ?? input.pollIntervalMs);
				}
			}
			errors = 0;
			input.succeeded();
		} catch (error) {
			input.failed(error, ++errors);
			if (errors >= MaximumScanErrors) throw error;
		}
		if (errors) {
			try {
				await pause(Math.min(1000, 20 * 2 ** errors), input.signal);
			} catch {
				return;
			}
		} else await input.changes.wait(version, delay, input.signal);
	}
}
