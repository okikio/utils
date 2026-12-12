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
	/** Shortest spacing set by a served policy. A host without policies uses the idle timer. */
	readonly everyMs: number | undefined;
	/** Spacing while nothing asks for a scan. */
	readonly idleMs: number;
	readonly signal: AbortSignal;
	recovered(): void;
	failed(error: unknown, consecutive: number): void;
}): RecoveryType {
	let next = Number.NEGATIVE_INFINITY;
	let kicked: (() => void) | undefined;
	let requested = false;
	const run = async () => {
		let consecutive = 0;
		while (!input.signal.aborted) {
			const last = performance.now();
			next = last + (input.everyMs ?? input.idleMs);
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
				if (consecutive > 0) {
					const backoff = Math.min(1000, 20 * 2 ** consecutive);
					// An idle host with no policies has no minimum retry interval. Its one-minute
					// idle timer must not extend the retry budget when the store is unavailable.
					if (input.everyMs === undefined) {
						next = performance.now() + backoff;
						await pause(backoff, input.signal);
						continue;
					}
					next = Math.max(next, performance.now() + backoff);
				} else if (!requested) {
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
				// A timer can truncate a fractional delay or wake early. Only the monotonic clock can release a scan.
				for (;;) {
					const remaining = next - performance.now();
					if (remaining <= 0) break;
					await pause(Math.ceil(remaining), input.signal);
				}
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
		delay: () => Math.max(0, next - performance.now()),
	};
}
