import { temporal } from '@okikio/duration/temporal';
import { elapsed as milliseconds } from '@okikio/duration';
import * as context from '@okikio/context';
import type { Encoded as EncodedFailure } from '@okikio/result/failure';
import type { QueueClaim } from './types.ts';

/**
 * Lifecycle state for one queue item.
 *
 * `queued` means the item may become claimable now or later.
 * `claimed` means one worker currently owns the item through a claim token.
 * The remaining states are terminal and keep stable item identity for result
 * lookup and idempotent key reuse.
 */
type ItemState = 'queued' | 'claimed' | 'completed' | 'failed' | 'cancelled';

/**
 * Process-local record for one queue item.
 *
 * One item keeps one stable id across retries and re-claims.
 * One claim id belongs to one lease attempt.
 * The `claim` field changes each time a worker gets a new lease.
 */
interface Item<Input, Output> {
	readonly id: string;
	readonly key?: string;
	readonly input: Input;
	/** Monotonic admission position, independent from priority and attempt. */
	readonly order: number;
	/** Retained source logical identity for redrive deduplication. */
	readonly redrivenFrom?: string;
	state: ItemState;
	priority: number;
	availableAt: Temporal.Instant;
	attempt: number;
	claim?: QueueClaim<Input> | undefined;
	output?: Output;
	failure?: EncodedFailure;
	cancellation?: unknown;
	/** Clock instant recorded on terminal transition for retention. */
	finishedAt?: number;
}

/**
 * One blocked caller waiting for a queue state change.
 *
 * Two wait groups exist:
 * - claim waiters block until eligible work exists;
 * - result waiters block until one item reaches terminal state.
 *
 * `unlink()` removes external listeners and timers so the waiter does not leak
 * resources after it settles.
 */
interface Waiter {
	readonly resolve: () => void;
	readonly reject: (reason: unknown) => void;
	readonly unlink: () => void;
}

/** Return whether an item has reached a terminal state that can no longer be claimed. */
function terminal<Input, Output>(item: Item<Input, Output>): boolean {
	return item.state === 'completed' || item.state === 'failed' || item.state === 'cancelled';
}

/**
 * Waits for queue state to change without transferring ownership.
 *
 * A waiter can settle in three ways:
 * - another queue operation wakes it;
 * - the context is cancelled;
 * - the queue clock reaches a delayed item or claim expiry.
 *
 * The helper only suspends the caller.
 * The helper does not change item ownership.
 * The helper does not expose mutable queue state while the caller sleeps.
 *
 * @internal
 */
function waitForChange(
	ctx: context.Context,
	clock: context.Clock,
	waiters: Set<Waiter>,
	delayMilliseconds?: number,
): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		const timer = delayMilliseconds === undefined ? undefined : new AbortController();
		const unlink = () => {
			ctx.signal.removeEventListener('abort', abort);
			timer?.abort();
		};
		const settle = (action: () => void) => {
			if (!waiters.delete(waiter)) return;
			unlink();
			action();
		};
		const abort = () => settle(() => reject(ctx.signal.reason));
		const waiter: Waiter = { resolve, reject, unlink };
		if (ctx.signal.aborted) {
			reject(ctx.signal.reason);
			return;
		}
		waiters.add(waiter);
		ctx.signal.addEventListener('abort', abort, { once: true });
		if (timer !== undefined) {
			void clock.sleep(Math.max(0, delayMilliseconds!), timer.signal).then(
				() => settle(resolve),
				(reason) => settle(() => reject(reason)),
			);
		}
	});
}

/**
 * Rejects every waiter in one waiter set with the same reason.
 *
 * @internal
 */
function rejectWaiters(waiters: Set<Waiter>, reason: unknown): void {
	for (const waiter of waiters) {
		waiters.delete(waiter);
		waiter.unlink();
		waiter.reject(reason);
	}
}

/**
 * Orders eligible queued items for deterministic claim selection.
 *
 * Higher priority sorts first.
 * FIFO insertion order breaks ties.
 * Availability is already filtered before the comparator runs.
 *
 * @internal
 */
/**
 * The `limit` claimable items that come first in priority/FIFO order. A claim of one item, the usual case, is a
 * single pass with no array; larger claims filter and sort.
 *
 * @internal
 */
function first<Input, Output>(
	items: Iterable<Item<Input, Output>>,
	now: Temporal.Instant,
	limit: number,
): Item<Input, Output>[] {
	const ready = (item: Item<Input, Output>) =>
		item.state === 'queued' && temporal.Instant.compare(item.availableAt, now) <= 0;
	if (limit === 1) {
		let best: Item<Input, Output> | undefined;
		for (const item of items) if (ready(item) && (best === undefined || compareItems(item, best) < 0)) best = item;
		return best === undefined ? [] : [best];
	}
	return [...items].filter(ready).sort(compareItems).slice(0, limit);
}

/** Order competing queue items before assigning a claim. */
function compareItems<Input, Output>(left: Item<Input, Output>, right: Item<Input, Output>): number {
	return right.priority - left.priority || left.order - right.order;
}

/**
 * Creates the fallback id source when the caller does not supply one.
 *
 * @internal
 */
function defaultId(): string {
	return crypto.randomUUID();
}

/**
 * Generates a unique item id that does not collide with current queue items.
 *
 * @internal
 */
function uniqueId<Input, Output>(createId: () => string, items: ReadonlyMap<string, Item<Input, Output>>): string {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const id = createId();
		assertKey(id);
		if (!items.has(id)) return id;
	}
	throw new Error('Queue ID source produced too many collisions.');
}

/**
 * Generates a unique claim id that does not collide with active claims.
 *
 * Only active claims matter here.
 * Queued and terminal states do not retain claim ownership.
 *
 * @internal
 */
function uniqueClaimId(createId: () => string, active: ReadonlySet<string>): string {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const id = createId();
		assertKey(id);
		if (!active.has(id)) return id;
	}
	throw new Error('Queue claim ID source produced too many collisions.');
}

/**
 * Rejects an empty claim owner before queue state records it.
 *
 * @internal
 */
function assertOwner(value: string): void {
	if (value.trim().length === 0) throw new TypeError('Queue claim owner must not be empty.');
}

/**
 * Rejects invalid item ids and deduplication keys before queue state records them.
 *
 * @internal
 */
function assertKey(value: string): void {
	if (value.trim().length === 0) throw new TypeError('Queue keys and identifiers must not be empty.');
	if (value.length > 512) throw new TypeError('Queue keys and identifiers must not exceed 512 characters.');
}

/**
 * Validates a positive safe integer used in queue policy.
 *
 * @internal
 */
function positiveInteger(value: number, label: string): number {
	if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${label} must be a positive safe integer.`);
	return value;
}

/**
 * Validates a safe integer used in queue policy.
 *
 * @internal
 */
function integer(value: number, label: string): number {
	if (!Number.isSafeInteger(value)) throw new TypeError(`${label} must be a safe integer.`);
	return value;
}

/**
 * Validates and normalizes a positive duration used by queue leases.
 *
 * @internal
 */
function positiveDuration(value: Temporal.Duration | Temporal.DurationLike | string, label: string): Temporal.Duration {
	return elapsedDuration(value, label, false);
}

/**
 * Validates and normalizes a non-negative duration used by retry delays.
 *
 * @internal
 */
function nonNegativeDuration(
	value: Temporal.Duration | Temporal.DurationLike | string,
	label: string,
): Temporal.Duration {
	return elapsedDuration(value, label, true);
}

/** Convert fixed days/weeks to hours while preserving submillisecond in-memory leases. */
function elapsedDuration(
	value: Temporal.Duration | Temporal.DurationLike | string,
	label: string,
	zero: boolean,
): Temporal.Duration {
	const parsed = temporal.Duration.from(value);
	const total = milliseconds(parsed);
	if (!Number.isFinite(total) || (zero ? total < 0 : total <= 0)) {
		throw new RangeError(`${label} must be ${zero ? 'non-negative' : 'positive'} elapsed time.`);
	}
	return parsed.with({ weeks: 0, days: 0, hours: parsed.hours + parsed.days * 24 + parsed.weeks * 168 });
}

/**
 * Calculates the bounded clock wait until one instant from another.
 *
 * The upper bound matches the supported `Clock.sleep()` range.
 * Delayed work and claim expiry can then schedule safe wake-ups.
 * Future fractional milliseconds round up so a pending item cannot spin on zero-delay waits.
 *
 * @internal
 */
function millisecondsUntil(instant: Temporal.Instant, now: Temporal.Instant): number {
	const difference = instant.epochNanoseconds - now.epochNanoseconds;
	if (difference <= 0n) return 0;
	const milliseconds = (difference + 999_999n) / 1_000_000n;
	return Number(milliseconds > 2_147_483_647n ? 2_147_483_647n : milliseconds);
}
export {
	assertKey,
	assertOwner,
	compareItems,
	defaultId,
	elapsedDuration,
	first,
	integer,
	type Item,
	type ItemState,
	millisecondsUntil,
	nonNegativeDuration,
	positiveDuration,
	positiveInteger,
	rejectWaiters,
	terminal,
	uniqueClaimId,
	uniqueId,
	type Waiter,
	waitForChange,
};
