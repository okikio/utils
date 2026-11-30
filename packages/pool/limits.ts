import { type Temporal, temporal } from '@okikio/duration/temporal';
import type { CreateOptions } from './types.ts';
import * as duration from '@okikio/duration';

/** Validated immutable limits captured before the pool starts provider work. */
export interface Limits {
	/** Minimum number of retained reusable values. */
	readonly minimum: number;
	/** Maximum number of values owned, leased, or being created. */
	readonly maximum: number;
	/** Queued continuations count until wake, abort, timeout or drain removes them. */
	readonly maximumWaiting: number;
	/** Maximum number of returned values retained while idle. */
	readonly maximumIdle: number;
	/** Maximum idle age before a reusable value is retired. */
	readonly maximumIdleAge?: Temporal.Duration;
	/** Absolute creation age checked before reuse and during maintenance. */
	readonly maximumAge?: Temporal.Duration;
	/** Maximum completed/granted leases before the value must retire. */
	readonly maximumUses?: number;
	/** Optional upper bound for one acquisition wait. */
	readonly acquireTimeout?: Temporal.Duration;
}

/** Validate and freeze pool limits before creating contexts or provider values. */
export function resolve<Value>(options: CreateOptions<Value>): Limits {
	const minimum = nonNegativeInteger(options.minimum ?? 0, 'pool minimum');
	const maximum = positiveInteger(options.maximum, 'pool maximum');
	const maximumWaiting = nonNegativeInteger(options.maximumWaiting, 'pool maximumWaiting');
	if (minimum > maximum) throw new TypeError('Pool minimum must not exceed maximum.');
	const maximumIdle = nonNegativeInteger(options.maximumIdle ?? maximum, 'pool maximumIdle');
	if (maximumIdle > maximum) throw new TypeError('Pool maximumIdle must not exceed maximum.');
	if (maximumIdle < minimum) throw new TypeError('Pool maximumIdle must not be less than minimum.');
	const maximumIdleAge = options.maximumIdleAge === undefined
		? undefined
		: nonNegativeDuration(options.maximumIdleAge, 'pool maximumIdleAge');
	const acquireTimeout = options.acquireTimeout === undefined
		? undefined
		: positiveDuration(options.acquireTimeout, 'pool acquireTimeout');
	const maximumAge = options.maximumAge === undefined
		? undefined
		: positiveDuration(options.maximumAge, 'pool maximumAge');
	const maximumUses = options.maximumUses === undefined
		? undefined
		: positiveInteger(options.maximumUses, 'pool maximumUses');
	return Object.freeze({
		minimum,
		maximum,
		maximumWaiting,
		maximumIdle,
		maximumIdleAge,
		maximumAge,
		maximumUses,
		acquireTimeout,
	});
}

/** Validate one positive integer before it becomes a capacity limit. */
export function positiveInteger(value: number, label: string): number {
	if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${label} must be a positive safe integer.`);
	return value;
}

/** Validate one non-negative integer before it becomes a capacity limit. */
export function nonNegativeInteger(value: number, label: string): number {
	if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${label} must be a non-negative safe integer.`);
	return value;
}

/** Normalize a positive duration before it becomes an acquisition timing rule. */
export function positiveDuration(
	value: Temporal.Duration | Temporal.DurationLike | string,
	label: string,
): Temporal.Duration {
	let parsed: Temporal.Duration;
	try {
		parsed = temporal.Duration.from(value);
	} catch {
		throw new TypeError(`${label} must be positive.`);
	}
	if (duration.compare(parsed, temporal.Duration.from('PT0S')) <= 0) throw new TypeError(`${label} must be positive.`);
	return parsed;
}

/** Normalize a non-negative duration before it becomes an idle-retirement timing rule. */
export function nonNegativeDuration(
	value: Temporal.Duration | Temporal.DurationLike | string,
	label: string,
): Temporal.Duration {
	let parsed: Temporal.Duration;
	try {
		parsed = temporal.Duration.from(value);
	} catch {
		throw new TypeError(`${label} must not be negative.`);
	}
	if (duration.compare(parsed, temporal.Duration.from('PT0S')) < 0) {
		throw new TypeError(`${label} must not be negative.`);
	}
	return parsed;
}
