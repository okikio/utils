import type { Encoded as EncodedFailure } from '@okikio/result/failure';

/** Operation attempted after a queue stopped accepting work. */
export class QueueClosedError extends Error {
	/** Reason recorded when the queue closed, if the caller supplied one. */
	readonly reason: unknown;

	/** Create a queue-closed error with the stored closure reason. */
	constructor(reason?: unknown) {
		super('Queue is closed.', reason === undefined ? undefined : { cause: reason });
		this.name = 'QueueClosedError';
		this.reason = reason;
	}
}

/** Queue active-item capacity was exhausted. */
export class QueueCapacityError extends Error {
	/** Active-item capacity that rejected the new admission. */
	readonly capacity: number;

	/** Create a capacity error that records the configured active-item limit. */
	constructor(capacity: number) {
		super(`Queue reached its active-item capacity of ${capacity}.`);
		this.name = 'QueueCapacityError';
		this.capacity = capacity;
	}
}

/** Local waiting-call capacity was exhausted before any listeners or timers were installed. */
export class QueueWaitCapacityError extends RangeError {
	/** Maximum waiting calls allowed by this queue view. */
	readonly capacity: number;
	/** Create a queue wait capacity error. */
	constructor(capacity: number) {
		super(`Queue reached its waiting-call capacity of ${capacity}.`);
		this.name = 'QueueWaitCapacityError';
		this.capacity = capacity;
	}
}

/** A queue reference does not identify a known item. */
export class QueueItemNotFoundError extends Error {
	/** Unknown item id supplied by the caller. */
	readonly itemId: string;

	/** Create an item-not-found error for one stable item id. */
	constructor(itemId: string) {
		super(`Queue item ${JSON.stringify(itemId)} was not found.`);
		this.name = 'QueueItemNotFoundError';
		this.itemId = itemId;
	}
}

/** A queue claim no longer owns the referenced item. */
export class StaleClaimError extends Error {
	/** Stable item id that the stale claim tried to mutate. */
	readonly itemId: string;
	/** QueueClaim id that no longer owns the item. */
	readonly claimId: string;

	/** Create a stale-claim error for one item id and claim id pair. */
	constructor(itemId: string, claimId: string) {
		super(`Queue claim ${JSON.stringify(claimId)} no longer owns item ${JSON.stringify(itemId)}.`);
		this.name = 'StaleClaimError';
		this.itemId = itemId;
		this.claimId = claimId;
	}
}

/** Result wait failed because the queue item reached a failed state. */
export class QueueItemFailedError extends Error {
	/** Stable item id that reached failed terminal state. */
	readonly itemId: string;
	/** Encoded failure committed for the item. */
	readonly failure: EncodedFailure;

	/** Create a result error that exposes the encoded item failure. */
	constructor(itemId: string, failure: EncodedFailure) {
		super(`Queue item ${JSON.stringify(itemId)} failed: ${failure.message}`);
		this.name = 'QueueItemFailedError';
		this.itemId = itemId;
		this.failure = failure;
	}
}

/** Result wait failed because the queue item was cancelled. */
export class QueueItemCancelledError extends Error {
	/** Stable item id that reached cancelled terminal state. */
	readonly itemId: string;
	/** Optional cancellation reason recorded on the item. */
	readonly reason: unknown;

	/** Create a result error that exposes the stored cancellation reason. */
	constructor(itemId: string, reason?: unknown) {
		super(`Queue item ${JSON.stringify(itemId)} was cancelled.`, reason === undefined ? undefined : { cause: reason });
		this.name = 'QueueItemCancelledError';
		this.itemId = itemId;
		this.reason = reason;
	}
}
