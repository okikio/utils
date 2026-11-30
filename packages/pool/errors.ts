import { type Temporal } from '@okikio/duration/temporal';

/** Acquisition attempted while a pool is draining or disposed. */
export class PoolUnavailableError extends Error {
	/** Lifecycle state that rejected the acquisition. */
	readonly state: 'draining' | 'disposed';
	/** Original drain/disposal reason when the owner supplied one. */
	readonly reason: unknown;

	/** Create one unavailable error without losing the owner-supplied stop reason. */
	constructor(state: 'draining' | 'disposed', reason?: unknown) {
		super(`Pool is ${state}.`, reason === undefined ? undefined : { cause: reason });
		this.name = 'PoolUnavailableError';
		this.state = state;
		this.reason = reason;
	}
}

/** Pool acquisition exceeded its configured timeout. */
export class PoolAcquireTimeoutError extends Error {
	/** Configured timeout that elapsed before a value became available. */
	readonly duration: Temporal.Duration;

	/** Create one acquisition-timeout error with the normalized configured duration. */
	constructor(duration: Temporal.Duration) {
		super(`Pool acquisition exceeded ${duration.toString()}.`);
		this.name = 'PoolAcquireTimeoutError';
		this.duration = duration;
	}
}

/** Acquisition rejected before enqueue because all waiting slots are occupied. */
export class PoolWaitLimitError extends Error {
	/** Configured waiting admission bound; zero disables queueing. */
	readonly maximumWaiting: number;
	/** Create a pool wait limit error. */
	constructor(maximumWaiting: number) {
		super(`Pool waiting limit of ${maximumWaiting} reached.`);
		this.name = 'PoolWaitLimitError';
		this.maximumWaiting = maximumWaiting;
	}
}

/** Exact-value selection cannot silently create a replacement or wait behind unrelated work. */
export class PoolSelectionError extends Error {
	/** Busy includes acquisition/return transitions; missing includes retired or unknown values. */
	readonly code: 'busy' | 'missing';
	/** Create a pool selection error. */
	constructor(code: 'busy' | 'missing') {
		super(`Pool value is ${code}.`);
		this.name = 'PoolSelectionError';
		this.code = code;
	}
}
