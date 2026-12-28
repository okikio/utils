import { DisposableStack } from '@okikio/dispose';
import { delay as standardDelay } from '@std/async/delay';
import * as durationCore from '@okikio/duration';
import { type Temporal, temporal } from '@okikio/duration/temporal';
import type { Clock, Context } from './types.ts';
import { SystemClock } from './clock.ts';
import { assertDelay } from './time.ts';
import { check, ContextCancelledError, millisecondsUntil } from './core.ts';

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
	const target = new temporal.Instant(ctx.clock.now().epochNanoseconds + nanoseconds);
	try {
		// Retain the zero-duration scheduling opportunity while slicing longer waits.
		do {
			await ctx.clock.sleep(millisecondsUntil(target, ctx.clock.now()), ctx.signal);
			check(ctx);
		} while (temporal.Instant.compare(ctx.clock.now(), target) < 0);
	} catch (error) {
		check(ctx);
		throw error;
	}
	check(ctx);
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
	if (ctx.signal.aborted) return Promise.reject(new ContextCancelledError(ctx.signal.reason));
	return new Promise<void>((resolve, reject) => {
		const resources = new DisposableStack();
		/** A synchronous resume is provisional until registration supplies its cleanup. */
		let registering = true;
		let settled = false;
		let outcome: { readonly kind: 'resume' } | { readonly kind: 'abort'; readonly reason: unknown } | undefined;
		/** Release both listeners once; preserve a rejection even when a cleanup also throws. */
		const settle = (): void => {
			if (registering || settled || outcome === undefined) return;
			settled = true;
			const selected = outcome;
			if (selected.kind === 'abort') {
				resources.defer(() => {
					throw selected.reason;
				});
			}
			try {
				resources.dispose();
				resolve();
			} catch (error) {
				reject(error);
			}
		};
		const resume = (): void => {
			outcome ??= { kind: 'resume' };
			settle();
		};
		const abort = (): void => {
			outcome ??= { kind: 'abort', reason: new ContextCancelledError(ctx.signal.reason) };
			settle();
		};
		try {
			resources.defer(() => ctx.signal.removeEventListener('abort', abort));
			ctx.signal.addEventListener('abort', abort, { once: true });
			if (ctx.signal.aborted) abort();
			if (outcome === undefined) resources.defer(listen(resume));
		} catch (error) {
			// A registration failure remains observable even after a synchronous
			// resume; the Promise has not yet reported successful completion.
			resources.defer(() => {
				throw error;
			});
			outcome ??= { kind: 'resume' };
		} finally {
			registering = false;
			settle();
		}
	});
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

/**
 * Delay for a bounded number of milliseconds using `@std/async/delay`.
 *
 * Passing an `AbortSignal` is equivalent to calling
 * `@std/async/delay(milliseconds, { signal })`. An `AbortController` is a
 * convenience accepted by this utility and is normalized to its signal.
 */
export function delay(
	milliseconds: number,
	cancellation?: AbortSignal | AbortController,
): Promise<void> {
	assertDelay(milliseconds);
	const hasSignal = cancellation !== undefined && 'signal' in cancellation;
	const signal = hasSignal ? cancellation.signal : cancellation;
	return signal === undefined ? standardDelay(milliseconds) : standardDelay(milliseconds, { signal });
}
