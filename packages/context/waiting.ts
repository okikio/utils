import { SuppressedError } from '@okikio/dispose';
import * as durationCore from '@okikio/duration';
import { type Temporal, temporal } from '@okikio/duration/temporal';
import type { Clock, Context } from './types.ts';
import { SystemClock } from './clock.ts';
import { assertDelay } from './time.ts';
import { check, ContextCancelledError, msUntil } from './core.ts';

/**
 * Wait for a context-scoped duration.
 *
 * Days and weeks are fixed elapsed time; months and years require an external
 * calendar and reject. Long waits use bounded timer slices while the absolute
 * target remains authoritative. A sub-millisecond remainder rounds up only at
 * the timer call, so the wait cannot finish early. Cancellation uses the context
 * error model and leaves the parent's resources with their existing owner.
 */
export async function wait(
	ctx: Pick<Context, 'clock' | 'deadline' | 'signal'>,
	duration: Temporal.Duration | Temporal.DurationLike | string,
): Promise<void> {
	check(ctx);
	const nanoseconds = durationCore.elapsedNanoseconds(duration);
	if (nanoseconds < 0n) throw new RangeError('Context wait duration must not be negative.');
	let now = ctx.clock.now();
	const target = new temporal.Instant(now.epochNanoseconds + nanoseconds);
	// A zero duration still yields once. If a timer wakes early, sleep only the remainder.
	do {
		try {
			await ctx.clock.sleep(msUntil(target, now), ctx.signal);
		} catch (error) {
			// Translate an abort into the context error, preserving independent clock failures.
			check(ctx);
			throw error;
		}
		check(ctx);
		now = ctx.clock.now();
	} while (temporal.Instant.compare(now, target) < 0);
}

/**
 * Wait for one external cooperative gate while the context remains cancellable.
 *
 * `listen` owns the external gate and returns the cleanup that removes its
 * resume callback. This helper owns the context abort listener and removes both
 * listeners before its Promise settles. Registration may resume or abort
 * synchronously; settlement waits until its cleanup callback is available.
 * Cleanup must be synchronous. A cleanup failure rejects, preserving a prior
 * cancellation or registration failure through SuppressedError. This helper
 * does not cancel work outside the gate.
 */
export function waitFor(
	ctx: Pick<Context, 'signal'>,
	listen: (resume: () => void) => () => void,
): Promise<void> {
	const { signal } = ctx;
	if (signal.aborted) return Promise.reject(new ContextCancelledError(signal.reason));
	const gate = Promise.withResolvers<void>();
	let cleanup: (() => void) | undefined;
	let registering = true;
	let finished = false;
	let failure: { reason: unknown } | undefined;

	// Registration may call resume before returning its cleanup. Record the
	// winner immediately but do not publish success until both listeners leave.
	function finish(): void {
		if (registering || !finished) return;
		try {
			cleanup?.();
		} catch (error) {
			fail(error);
		}
		try {
			signal.removeEventListener('abort', abort);
		} catch (error) {
			fail(error);
		}
		if (failure) gate.reject(failure.reason);
		else gate.resolve();
	}

	function fail(error: unknown): void {
		failure = { reason: failure ? new SuppressedError(error, failure.reason) : error };
	}

	function resume(): void {
		if (finished) return;
		finished = true;
		finish();
	}

	function abort(): void {
		if (finished) return;
		fail(new ContextCancelledError(signal.reason));
		resume();
	}

	try {
		signal.addEventListener('abort', abort, { once: true });
		if (signal.aborted) abort();
		if (!finished) cleanup = listen(resume);
	} catch (error) {
		// A registration error still matters after a synchronous resume or abort.
		fail(error);
		finished = true;
	}
	registering = false;
	finish();
	return gate.promise;
}

/**
 * Return whether a value settles before the supplied clock reaches a duration.
 *
 * Settlement includes fulfillment and rejection. This helper does not cancel the
 * value when time expires. It only cancels its own clock wait, so a host can
 * continue its existing shutdown or cleanup policy after a `false` result.
 */
export async function settles(
	value: PromiseLike<unknown>,
	milliseconds: number,
	clock: Pick<Clock, 'sleep'> = SystemClock,
): Promise<boolean> {
	if (milliseconds <= 0) return false;
	assertDelay(milliseconds);
	const controller = new AbortController();
	try {
		return await Promise.race([
			Promise.resolve(value).then(() => true, () => true),
			clock.sleep(milliseconds, controller.signal).then(() => false),
		]);
	} finally {
		controller.abort();
	}
}
