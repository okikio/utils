import { abortReason, assertDelay, elapsedTarget, toInstant } from './time.ts';
import { temporal } from '@okikio/duration/temporal';
import { type Temporal } from '@okikio/duration/temporal';
import { delay } from './delay.ts';
import type { Clock } from './types.ts';

/** Clock backed by the selected local Temporal implementation and the runtime's timer queue. */
export const SystemClock: Readonly<Clock> = Object.freeze(
	{
		now: (): Temporal.Instant => temporal.Now.instant(),
		sleep: (milliseconds: number, signal: AbortSignal | undefined): Promise<void> => delay(milliseconds, signal),
	} satisfies Clock,
);

/** One simulated sleep and its abort registration. Waking or aborting removes the same waiter before settling it. */
export type TestClockWaiter = Readonly<{
	target: Temporal.Instant;
	resolve: () => void;
	reject: (reason?: unknown) => void;
	signal?: AbortSignal;
	abort?: () => void;
}>;

/** Mutable deterministic clock intended for tests and simulations. */
export class TestClock implements Clock {
	/** Current simulated instant. Moving time wakes sleepers but does not run their asynchronous continuations. */
	#instant: Temporal.Instant;
	/** Live sleeps only; abort and wake remove each waiter and its listener exactly once. */
	readonly #waiters = new Set<TestClockWaiter>();

	/** Start from a chosen absolute instant; the default is 2000-01-01 UTC and schedules no native timer. */
	constructor(initial: Temporal.Instant | string = '2000-01-01T00:00:00Z') {
		this.#instant = toInstant(initial);
	}

	/** Return the current deterministic instant. */
	now(): Temporal.Instant {
		return this.#instant;
	}

	/** Wait until deterministic time advances by the requested milliseconds. */
	sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
		assertDelay(milliseconds);
		if (signal?.aborted) return Promise.reject(abortReason(signal));
		if (milliseconds === 0) return Promise.resolve();
		const target = this.#instant.add({ milliseconds });
		const result = Promise.withResolvers<void>();
		// A timer and an abort can be ready in the same turn. The first one
		// to remove this waiter owns settlement and must detach the listener.
		const waiter: TestClockWaiter = {
			target,
			resolve: result.resolve,
			reject: result.reject,
			signal,
			abort: signal ? abort : undefined,
		};
		const waiters = this.#waiters;
		function abort(): void {
			if (waiters.delete(waiter)) result.reject(signal?.reason);
		}
		waiters.add(waiter);
		try {
			signal?.addEventListener('abort', abort, { once: true });
			if (signal?.aborted) abort();
		} catch (error) {
			waiters.delete(waiter);
			try {
				signal?.removeEventListener('abort', abort);
			} catch (cleanup) {
				result.reject(new AggregateError([error, cleanup], 'Clock registration and cleanup failed.'));
			}
			result.reject(error);
		}
		return result.promise;
	}

	/** Find the earliest wake time in one pass. A simulation needs only this target, so skip sorting a snapshot. */
	next(): Temporal.Instant | undefined {
		let earliest: Temporal.Instant | undefined;
		for (const { target } of this.#waiters) {
			if (!earliest || temporal.Instant.compare(target, earliest) < 0) earliest = target;
		}
		return earliest;
	}

	/** Inspect ordered due instants without acquiring, waking or cancelling any sleeper. */
	pending(): readonly Temporal.Instant[] {
		return Object.freeze([...this.#waiters].map((waiter) => waiter.target).sort(temporal.Instant.compare));
	}

	/** Set deterministic time and release sleepers whose target is now due. */
	set(instant: Temporal.Instant | string): void {
		this.#instant = toInstant(instant);
		this.#wake();
	}

	/** Advance deterministic time and release sleepers whose target is now due. */
	advance(duration: Temporal.Duration | Temporal.DurationLike | string): Temporal.Instant {
		this.#instant = elapsedTarget(this.#instant, duration);
		this.#wake();
		return this.#instant;
	}

	/** Promise continuations run later. Delete due entries in place without copying every sleeper. */
	#wake(): void {
		for (const waiter of this.#waiters) {
			if (temporal.Instant.compare(waiter.target, this.#instant) > 0) continue;
			this.#waiters.delete(waiter);
			try {
				if (waiter.abort) waiter.signal?.removeEventListener('abort', waiter.abort);
				waiter.resolve();
			} catch (error) {
				// A faulty host must not leave this or any later sleeper pending.
				waiter.reject(error);
			}
		}
	}
}
