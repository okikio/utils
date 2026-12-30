/** Shared timer primitive for the system clock and direct delay calls. @module */
import { delay as standardDelay } from '@std/async/delay';
import { assertDelay } from './time.ts';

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
