import { SuppressedError } from '@okikio/dispose';
import * as durationCore from '@okikio/duration';
import { type Temporal, temporal } from '@okikio/duration/temporal';
import type { Clock, Context } from './types.ts';
import { SystemClock } from './clock.ts';
import { assertDelay } from './time.ts';
import { check, ContextCancelledError, msUntil } from './core.ts';

type Duration = Temporal.Duration | Temporal.DurationLike | string;
type Timer = Pick<Context, 'clock' | 'deadline' | 'signal'>;
type Registration = (resume: () => void) => () => void;

/**
 * Pause for elapsed time. Use sleep({ seconds: 1 }) on the system clock or
 * sleep(request, { seconds: 1 }) to use the request clock and cancellation.
 * No event needs to fire. For a producer's callback use pause.
 *
 * Days and weeks are fixed elapsed time. Months and years need a calendar
 * and reject. Long waits sleep in slices and check the absolute target again.
 * Even zero waits for a turn. The old spelling wait is also available.
 */
export function sleep(duration: Temporal.Duration | Temporal.DurationLike | string): Promise<void>;
/** Sleep on the request clock. Its cancellation or deadline interrupts the wait. */
export function sleep(
	request: Pick<Context, 'clock' | 'deadline' | 'signal'>,
	duration: Temporal.Duration | Temporal.DurationLike | string,
): Promise<void>;
/** Calculate one target on the selected clock. An early wake sleeps only the remainder. */
export async function sleep(...args: [Duration] | [Timer, Duration]): Promise<void> {
	const request = args.length === 2 ? args[0] : undefined;
	const duration = args.length === 2 ? args[1] : args[0];
	if (request) check(request);
	const clock = request?.clock ?? SystemClock;
	const nanoseconds = durationCore.elapsedNanoseconds(duration);
	if (nanoseconds < 0n) throw new RangeError('Context wait duration must not be negative.');
	let now = clock.now();
	const target = new temporal.Instant(now.epochNanoseconds + nanoseconds);
	do {
		try {
			await clock.sleep(msUntil(target, now), request?.signal);
		} catch (error) {
			// Preserve independent clock failures. Translate cancellation only
			// when the request actually expired or its owner stopped the work.
			if (request) check(request);
			throw error;
		}
		// A clock can resolve just before the owner cancels this continuation.
		if (request) check(request);
		now = clock.now();
	} while (temporal.Instant.compare(now, target) < 0);
}

/**
 * Pause only the caller that awaits this promise. Other work on the request
 * continues. The producer calls resume() when its event occurs.
 * Return a synchronous cleanup from register. It runs once before settlement,
 * even when the producer calls resume before returning its cleanup.
 *
 * Pass a request first to reject on cancellation. Without one, a producer
 * that never calls resume can leave the promise pending indefinitely.
 * The old spelling waitFor is also available.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * const queue = new EventTarget();
 * const ready = context.pause((resume) => {
 *   queue.addEventListener('free', resume);
 *   return () => queue.removeEventListener('free', resume);
 * });
 * queue.dispatchEvent(new Event('free'));
 * await ready;
 * ```
 */
export function pause(register: (resume: () => void) => () => void): Promise<void>;
/** Stop listening if the request is cancelled before the producer calls resume. */
export function pause(
	request: Pick<Context, 'signal'>,
	register: (resume: () => void) => () => void,
): Promise<void>;
/** Register once. Skip registration entirely when cancellation has already won. */
export function pause(...args: [Registration] | [Pick<Context, 'signal'>, Registration]): Promise<void> {
	const signal = args.length === 2 ? args[0].signal : undefined;
	if (signal?.aborted) return Promise.reject(new ContextCancelledError(signal.reason));
	const register = args.length === 2 ? args[1] : args[0];
	return new CallbackWait().start(register, signal);
}

/** A queue can keep calling an old resume function. Once it wins or loses,
 * that function must no longer hold the queue, request or settled promise. */
class CallbackWait {
	#result: PromiseWithResolvers<void> | undefined;
	#signal: AbortSignal | undefined;
	#cleanup: (() => void) | undefined;
	#registered = false;
	#finished = false;
	#failure: { reason: unknown } | undefined;

	start(register: Registration, signal?: AbortSignal): Promise<void> {
		const result = Promise.withResolvers<void>();
		this.#result = result;
		this.#signal = signal;
		try {
			signal?.addEventListener('abort', this.#abort, { once: true });
			if (signal?.aborted) this.#abort();
			if (!this.#finished) this.#cleanup = register(this.#resume);
		} catch (error) {
			// Registration can fail even after it has called resume.
			this.#fail(error);
			this.#finished = true;
		}
		this.#registered = true;
		if (this.#finished) this.#settle();
		return result.promise;
	}

	// These two callbacks leave the instance. A producer may call either
	// during registration, before we know which cleanup to run.
	readonly #resume = (): void => {
		if (this.#finished) return;
		this.#finished = true;
		if (this.#registered) this.#settle();
	};

	readonly #abort = (): void => {
		if (this.#finished) return;
		this.#fail(new ContextCancelledError(this.#signal?.reason));
		this.#resume();
	};

	#fail(error: unknown): void {
		this.#failure = { reason: this.#failure ? new SuppressedError(error, this.#failure.reason) : error };
	}

	/** Try both releases. A failed cleanup must not hide the cancellation. */
	#settle(): void {
		const result = this.#result!;
		const cleanup = this.#cleanup;
		this.#result = undefined;
		this.#cleanup = undefined;
		try {
			cleanup?.();
		} catch (error) {
			this.#fail(error);
		}
		try {
			this.#signal?.removeEventListener('abort', this.#abort);
		} catch (error) {
			this.#fail(error);
		}
		this.#signal = undefined;
		if (this.#failure) result.reject(this.#failure.reason);
		else result.resolve();
		this.#failure = undefined;
	}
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
