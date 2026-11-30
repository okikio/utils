/**
 * Recovery of expired claims and due waits, on its own timer. Before this split, recovery ran inside the claim
 * loop, so claims waited behind it.
 *
 * An idle worker recovers every `max(recoverEveryMs, pollIntervalMs)`, as often as the old loop woke up. When the
 * claim loop sees work due now that it cannot take (an expired claim or wait), it calls `kick()`, and recovery runs
 * as soon as `recoverEveryMs` has passed since the last run. So `recoverEveryMs` stays the shortest spacing, not a
 * polling rate.
 * @module
 */
import { pause } from '../client.ts';

/** How many expired rows one recovery scan handles. */
export const RecoveryBatch = 64;

/** A running recovery timer. */
export interface RecoveryType {
	/** Resolves after the last scan once the signal aborts. */
	readonly done: Promise<void>;
	/** Ask for a scan as soon as the minimum spacing allows. */
	kick(): void;
	/** Milliseconds until the next scan may run. */
	delay(): number;
}

/** Start recovery: once now, then on the schedule above. */
export function recovery(input: {
	readonly recover: (limit: number) => Promise<void>;
	/** Shortest spacing between scans. */
	readonly everyMs: number;
	/** Spacing while nothing asks for a scan. */
	readonly idleMs: number;
	readonly signal: AbortSignal;
	recovered(): void;
	failed(error: unknown, consecutive: number): void;
}): RecoveryType {
	let last = Number.NEGATIVE_INFINITY;
	let kicked: (() => void) | undefined;
	let requested = false;
	const run = async () => {
		let consecutive = 0;
		while (!input.signal.aborted) {
			last = performance.now();
			requested = false;
			try {
				await input.recover(RecoveryBatch);
				consecutive = 0;
				input.recovered();
			} catch (error) {
				if (input.signal.aborted) return;
				input.failed(error, ++consecutive);
			}
			try {
				// After a failure, retry with backoff: 40 ms, 80 ms, and so on up to 1 s.
				if (consecutive > 0) {
					await pause(Math.min(input.everyMs, 1000, 20 * 2 ** consecutive), input.signal);
					continue;
				}
				// Otherwise wait the idle spacing, cut short by kick(), but never less than everyMs.
				if (!requested) {
					// Cancel the losing timer when kick() wins, so no idle timer outlives its wait.
					const stop = new AbortController();
					const woken = new Promise<void>((resolve) => kicked = resolve);
					const timer = pause(
						Math.max(0, last + input.idleMs - performance.now()),
						AbortSignal.any([input.signal, stop.signal]),
					);
					try {
						await Promise.race([timer, woken]);
					} finally {
						stop.abort();
						await timer.catch(() => {});
					}
					input.signal.throwIfAborted();
				}
				kicked = undefined;
				const minimum = last + input.everyMs - performance.now();
				if (minimum > 0) await pause(minimum, input.signal);
			} catch {
				return;
			}
		}
	};
	return {
		done: run(),
		kick() {
			requested = true;
			kicked?.();
		},
		delay: () => Math.max(0, last + input.everyMs - performance.now()),
	};
}
