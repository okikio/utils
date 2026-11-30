/**
 * Recovery of expired claims and due waits, on its own timer. Before this split, recovery ran inside the claim
 * loop, so claims waited behind it.
 * @module
 */
import { repeat } from './renewal.ts';

/** How many expired rows one recovery scan handles. */
export const RecoveryBatch = 64;

/**
 * Recover once at start, then every `everyMs`. After each scan it calls `recovered()`, so the claim loop scans for
 * the work that recovery made ready.
 */
export function recovery(input: {
	readonly recover: (limit: number) => Promise<void>;
	readonly everyMs: number;
	readonly signal: AbortSignal;
	recovered(): void;
	failed(error: unknown, consecutive: number): void;
}): Promise<void> {
	return repeat({
		everyMs: input.everyMs,
		signal: input.signal,
		run: () => input.recover(RecoveryBatch),
		succeeded: input.recovered,
		failed: input.failed,
	});
}
