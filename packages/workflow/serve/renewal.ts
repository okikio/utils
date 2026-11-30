/**
 * Timers that keep a worker's registration and recovery going on their own schedule, apart from the claim loop.
 * A slow claim no longer delays host renewal, and a recovery scan no longer delays claims.
 * @module
 */
import { pause } from '../client.ts';

/** What a repeating task reports. */
export interface RepeatType {
	/** Run once now and then every `everyMs` until `signal` aborts. */
	readonly everyMs: number;
	/** Wait before the first run. Default 0. */
	readonly delayMs?: number;
	readonly signal: AbortSignal;
	/** The task. Its rejection is reported, and the timer keeps going. */
	run(): Promise<void>;
	/** Called after each success. */
	succeeded(): void;
	/** Called after each failure with the count of failures in a row. */
	failed(error: unknown, consecutive: number): void;
}

/**
 * Run a task on a fixed interval until the signal aborts. Resolves after the last run ends. After a failure it
 * retries sooner, with backoff: 40 ms, 80 ms, and so on up to 1 s, or `everyMs` if that is shorter.
 */
export async function repeat(task: RepeatType): Promise<void> {
	let consecutive = 0;
	let wait = task.delayMs ?? 0;
	while (!task.signal.aborted) {
		if (wait > 0) {
			try {
				await pause(wait, task.signal);
			} catch {
				return;
			}
		}
		const started = performance.now();
		try {
			await task.run();
			consecutive = 0;
			task.succeeded();
		} catch (error) {
			if (task.signal.aborted) return;
			task.failed(error, ++consecutive);
		}
		wait = consecutive > 0
			? Math.min(task.everyMs, 1000, 20 * 2 ** consecutive)
			: Math.max(0, task.everyMs - (performance.now() - started));
	}
}

/**
 * Renew the host registration every second, so its lease (15 s) stays live while the claim loop waits on a
 * slow query. It keeps renewing while the worker drains, until the worker closes.
 */
export function renewal(input: {
	readonly renew: () => Promise<void>;
	readonly signal: AbortSignal;
	succeeded(): void;
	failed(error: unknown, consecutive: number): void;
}): Promise<void> {
	return repeat({
		everyMs: 1000,
		delayMs: 1000,
		signal: input.signal,
		run: input.renew,
		succeeded: input.succeeded,
		failed: input.failed,
	});
}
