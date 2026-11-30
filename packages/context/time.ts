import * as durationCore from '@okikio/duration';
import { temporal } from '@okikio/duration/temporal';
import { type Temporal } from '@okikio/duration/temporal';

/** Validate the bounded timer range shared by system and deterministic clocks. @internal */
export function assertDelay(milliseconds: number): void {
	if (!Number.isFinite(milliseconds) || milliseconds < 0 || milliseconds > 2147483647) {
		throw new RangeError('Delay must be between 0 and 2147483647 milliseconds.');
	}
}

/** Preserve the signal's exact rejection reason, including an explicit null. @internal */
export function abortReason(signal: AbortSignal): unknown {
	return signal.reason;
}

/** Add fixed elapsed units exactly; calendar units cannot choose their own anchor or time zone. @internal */
export function elapsedTarget(
	instant: Temporal.Instant,
	duration: Temporal.Duration | Temporal.DurationLike | string,
): Temporal.Instant {
	return new temporal.Instant(instant.epochNanoseconds + durationCore.elapsedNanoseconds(duration));
}

/**
 * Accept either an existing instant or ISO instant text for a deterministic clock.
 *
 * @internal
 */
export function toInstant(value: Temporal.Instant | string): Temporal.Instant {
	return typeof value === 'string' ? temporal.Instant.from(value) : value;
}
