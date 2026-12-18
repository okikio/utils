import { temporal } from '@okikio/duration/temporal';
import { EventBus } from '@okikio/observables/events';
import * as context from '@okikio/context';
import type { Context } from '@okikio/context';
import { policy } from './policy.ts';
import type { MemoryQueueOptions, QueueClaim, QueueEventType, QueuePruneResult } from './types.ts';
import { QueueClosedError, QueueItemNotFoundError, QueueWaitCapacityError, StaleClaimError } from './errors.ts';
import {
	defaultId,
	type Item,
	positiveDuration,
	positiveInteger,
	uniqueClaimId,
	type Waiter,
	waitForChange,
} from './ordering.ts';

/** Own claim authority and retention behind the public facade. */
class QueueState<Input, Output> {
	/** Maximum number of queued or claimed items admitted at one time. */
	readonly capacity: number;
	/** Pending result/claim waits share a bounded local admission budget. */
	readonly maximumWaiters: number;
	/** Currently reserved wait slots across claim and result operations, released on settlement. */
	waiting = 0;
	/** Terminal state is retained only within this shared queue policy. */
	readonly retention: ReturnType<typeof policy>['retention'];
	/** Insertion-ordered terminal identities avoid rescanning active work during pruning. */
	readonly terminal = new Set<string>();
	/** Active admissions are counted on transitions, not by repeated snapshots. */
	activeCount = 0;
	/** Clock used for availability, claim expiry, retry delay, and renewal. */
	readonly clock: Context['clock'];
	/** Caller-supplied or default source for item and claim identifiers. */
	readonly id: () => string;
	/** Lease duration used when a claim does not override it. */
	readonly duration: Temporal.Duration;
	/** Lifecycle event source disposed when the queue closes. */
	readonly events = new EventBus<QueueEventType>();
	/** Ids of live claims, so a new claim id is checked for collisions without scanning every item. */
	readonly claims = new Set<string>();
	/**
	 * No live claim expires before this instant, so expiry can skip its scan until then. It is a lower bound: a claim
	 * that ends or is renewed leaves it early, which costs one extra scan, and each scan sets it exactly again.
	 */
	expiry: Temporal.Instant | undefined;
	/** Authoritative record for every admitted logical item, including terminals. */
	readonly items = new Map<string, Item<Input, Output>>();
	/** Stable idempotency key to logical item identity. Terminal mappings remain reusable. */
	readonly keys = new Map<string, string>();
	/** Callers blocked until global claimability may have changed. */
	readonly claimWaiters = new Set<Waiter>();
	/** Callers waiting for one exact item to reach a terminal state. */
	readonly resultWaiters = new Map<string, Set<Waiter>>();
	/** FIFO tie-breaker assigned once when each logical item is admitted. */
	order = 0;
	/** Whether admission and claiming have stopped permanently. */
	closed = false;
	/** Caller-supplied closure reason retained for later rejected operations. */
	reason: unknown;

	/** Instance-bound cursors cannot accidentally paginate another memory queue. */
	readonly inspectionId = crypto.randomUUID();
	/** Direct sequence lookup makes each page's scan budget independent from earlier pages. */
	readonly positions = new Map<number, Item<Input, Output>>();
	constructor(options: MemoryQueueOptions) {
		const limits = policy(options);
		this.capacity = limits.capacity;
		this.maximumWaiters = positiveInteger(options.maximumWaiters ?? 1000, 'maximum waiters');
		this.retention = limits.retention;
		this.clock = options.clock ?? context.SystemClock;
		this.id = options.id ?? defaultId;
		this.duration = positiveDuration(options.defaultClaimDuration ?? { seconds: 30 }, 'default claim duration');
	}

	/** Reject new admission and claiming after the permanent close transition. */
	open(): void {
		if (this.closed) throw new QueueClosedError(this.reason);
	}

	/** Count queued and claimed items; terminal identities do not consume active capacity. */
	active(): number {
		return this.activeCount;
	}

	/** Return the authoritative mutable record for one stable logical item id. */
	item(id: string): Item<Input, Output> {
		const item = this.items.get(id);
		if (item === undefined) throw new QueueItemNotFoundError(id);
		return item;
	}

	/**
	 * Require exact current claim ownership before a consumer-scoped mutation.
	 *
	 * Expiry runs first. Item id, claim id, owner, and claimed state must all still
	 * match, so a late worker cannot complete, fail, retry, renew, or cancel work
	 * that a newer attempt owns.
	 */
	claimed(claim: QueueClaim<Input>): Item<Input, Output> {
		this.expire();
		const item = this.item(claim.itemId);
		if (item.state !== 'claimed' || item.claim?.id !== claim.id || item.claim.owner !== claim.owner) {
			throw new StaleClaimError(claim.itemId, claim.id);
		}
		return item;
	}

	/** Observer failures cannot interrupt the remaining authoritative transition or waiter release. */
	emit(event: QueueEventType): void {
		try {
			this.events.emit(event);
		} catch { /* Observation only. */ }
	}

	/** Reserve waiter capacity before installing listeners or timers, then release it on every exit. */
	async change(ctx: Context, waiters: Set<Waiter>, milliseconds?: number): Promise<void> {
		if (this.waiting >= this.maximumWaiters) throw new QueueWaitCapacityError(this.maximumWaiters);
		this.waiting++;
		try {
			await waitForChange(ctx, this.clock, waiters, milliseconds);
		} finally {
			this.waiting--;
		}
	}

	/** Move one eligible logical item into a new temporary ownership attempt. */
	take(item: Item<Input, Output>, owner: string, duration: Temporal.Duration): QueueClaim<Input> {
		const claimedAt = this.clock.now();
		const claim = Object.freeze({
			id: uniqueClaimId(this.id, this.claims),
			itemId: item.id,
			owner,
			value: item.input,
			attempt: item.attempt + 1,
			claimedAt,
			expiresAt: claimedAt.add(duration),
		});
		item.state = 'claimed';
		item.attempt = claim.attempt;
		item.claim = claim;
		this.claims.add(claim.id);
		this.bound(claim.expiresAt);
		this.emit(
			Object.freeze({ type: 'claimed', itemId: item.id, claimId: claim.id, owner, attempt: claim.attempt }),
		);
		return claim;
	}

	/** Lower the expiry bound to `instant` when it is earlier. */
	bound(instant: Temporal.Instant): void {
		if (this.expiry === undefined || temporal.Instant.compare(instant, this.expiry) < 0) this.expiry = instant;
	}

	/** End an item's claim, if it has one, and forget its id. */
	release(item: Item<Input, Output>): void {
		if (item.claim !== undefined) this.claims.delete(item.claim.id);
		item.claim = undefined;
	}

	/** Return every expired live claim to queued state before ownership is observed. */
	expire(): void {
		const now = this.clock.now();
		if (this.expiry === undefined || temporal.Instant.compare(this.expiry, now) > 0) return;
		this.expiry = undefined;
		for (const item of this.items.values()) {
			if (item.state !== 'claimed' || item.claim === undefined) continue;
			if (temporal.Instant.compare(item.claim.expiresAt, now) > 0) {
				this.bound(item.claim.expiresAt);
				continue;
			}
			const expired = item.claim;
			item.state = 'queued';
			this.release(item);
			item.availableAt = now;
			this.emit(Object.freeze({ type: 'claim-expired', itemId: item.id, claimId: expired.id }));
		}
	}

	/** Return the next instant that can change claimability for one known item. */
	next(item: Item<Input, Output>): Temporal.Instant | undefined {
		if (item.state === 'queued') return item.availableAt;
		if (item.state === 'claimed') return item.claim?.expiresAt;
		return undefined;
	}

	/** Return the earliest delayed-availability or claim-expiry instant across the queue. */
	soonest(): Temporal.Instant | undefined {
		let next: Temporal.Instant | undefined;
		for (const item of this.items.values()) {
			const candidate = this.next(item);
			if (candidate !== undefined && (next === undefined || temporal.Instant.compare(candidate, next) < 0)) {
				next = candidate;
			}
		}
		return next;
	}

	/** Release every observer waiting for this exact logical item to settle. */
	settle(item: Item<Input, Output>): void {
		// Result waiters retain this record even if retention pruning removes its map entry.
		this.activeCount -= 1;
		item.finishedAt = this.clock.now().epochMilliseconds;
		this.terminal.add(item.id);
		this.prune(1000);
		const waiters = this.resultWaiters.get(item.id);
		if (waiters === undefined) return;
		this.resultWaiters.delete(item.id);
		for (const waiter of waiters) {
			waiter.unlink();
			waiter.resolve();
		}
	}

	/** Remove only terminal ownership. Waiting callers hold their settled record even after pruning. */
	prune(limit: number): QueuePruneResult {
		let deleted = 0;
		let more = false;
		const cutoff = this.clock.now().epochMilliseconds - this.retention.milliseconds;
		for (const id of this.terminal) {
			const item = this.items.get(id)!;
			if (this.terminal.size <= this.retention.limit && item.finishedAt! > cutoff) break;
			if (deleted === limit) {
				more = true;
				break;
			}
			this.terminal.delete(id);
			this.items.delete(id);
			this.positions.delete(item.order);
			if (item.key !== undefined && this.keys.get(item.key) === id) this.keys.delete(item.key);
			deleted += 1;
			this.emit(Object.freeze({ type: 'pruned', itemId: id }));
		}
		return Object.freeze({ deleted, more });
	}

	/** Broadcast a possible claimability change; each waiter re-checks authoritative state after waking. */
	wake(): void {
		for (const waiter of this.claimWaiters) {
			this.claimWaiters.delete(waiter);
			waiter.unlink();
			waiter.resolve();
		}
	}
}
export { QueueState };
