/**
 * The generic cell rate algorithm (GCRA). It limits starts to an average rate with a burst, keeping one number per
 * limit: the theoretical arrival time `tat`, the time at which the limit would be fully idle again.
 *
 * ```text
 * emission  = 1000 / perSecond ms        (time one start "uses")
 * tolerance = emission * (burst - 1)     (how far ahead of now tat may run)
 * allowed   when max(tat, now) - now <= tolerance; then tat := max(tat, now) + emission
 * ```
 *
 * With `perSecond: 2, burst: 3`, three starts pass at once after an idle period, then one every 500 ms.
 * @module
 */
import type { RateType } from './types.ts';

/** The state of one rate limit. Start from `{ tat: -Infinity }`. */
export interface GcraStateType {
	tat: number;
}

/** Validate a rate. Throws `RangeError` for a rate that would never allow a start. */
export function assertRate(rate: RateType): void {
	if (!(rate.perSecond > 0) || !Number.isFinite(rate.perSecond)) {
		throw new RangeError('A rate needs a finite perSecond above 0.');
	}
	if (!Number.isInteger(rate.burst) || rate.burst < 1) {
		throw new RangeError('A rate burst must be an integer of 1 or more.');
	}
}

/**
 * The time from which a start is allowed: `now` or earlier when allowed now, otherwise a later time.
 * Does not change the state.
 */
export function due(state: GcraStateType, rate: RateType, now: number): number {
	const emission = 1000 / rate.perSecond;
	const tat = Math.max(state.tat, now);
	return tat - emission * (rate.burst - 1);
}

/** Record one start at `now`. Call only after `due()` is at or before `now`. */
export function spend(state: GcraStateType, rate: RateType, now: number): void {
	state.tat = Math.max(state.tat, now) + 1000 / rate.perSecond;
}
