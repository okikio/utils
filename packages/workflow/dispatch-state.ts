import { temporal } from '@okikio/duration/temporal';
import * as context from '@okikio/context';
import { rejection } from './affinity.ts';
import * as assert from './assert.ts';
import * as placement from './placement.ts';
import type { ActivityClaimType, ExecutorLeaseType, MemoryDispatchOptions } from './types.ts';
import { DispatchClosedError, StaleActivityClaimError, StaleExecutorError } from './errors.ts';
import { executorKey, type ExecutorState, type ItemState, uniqueClaim, type Waiter } from './dispatch-wait.ts';

/** Own executor placement and lease expiry behind the public facade. */
class DispatchState {
	readonly capacity: number;
	readonly clock: context.Clock;
	readonly id: () => string;
	readonly items = new Map<string, ItemState>();
	/** Ids of live claims, so a new claim id is checked for collisions without scanning every item. */
	readonly claimIds = new Set<string>();
	/** Items that are not terminal. Items are never removed, so this saves a scan on every admission. */
	unfinished = 0;
	/**
	 * No live claim expires before this instant, so expiry can skip its item scan until then. It is a lower bound: a
	 * claim that ends or is renewed leaves it early, which costs one extra scan, and each scan sets it exactly again.
	 */
	expiry: Temporal.Instant | undefined;
	/** Admission keys retain the original item ID so retries resolve to the same logical work. */
	readonly keys = new Map<string, string>();
	/** Live and draining registrations remain addressable by their exact lease ID. */
	readonly executors = new Map<string, ExecutorState>();
	/** Current registration per engine and host; replacing it revokes the previous lease. */
	readonly current = new Map<string, ExecutorState>();
	/** Keep generations after removal so returning hosts cannot reuse stale authority. */
	readonly generations = new Map<string, number>();
	/** Trusted namespace registration and incarnation authority, independent of live executor leases. */
	readonly topology = new placement.Registry();
	/** Wake blocked claims to recheck both eligible work and capacity. */
	readonly claimWaiters = new Set<Waiter>();
	/** Wait for one item's terminal result without waking subscribers for unrelated work. */
	readonly resultWaiters = new Map<string, Set<Waiter>>();
	/** Wake observers of claim and registration state changes. */
	readonly stateWaiters = new Set<Waiter>();
	order = 0;
	closed = false;
	reason: unknown;
	constructor(options: MemoryDispatchOptions) {
		this.capacity = options.capacity === undefined
			? Number.POSITIVE_INFINITY
			: assert.positive(options.capacity, 'dispatch capacity');
		this.clock = options.clock ?? context.SystemClock;
		this.id = options.id ?? (() => crypto.randomUUID());
	}

	/** Use the first placement choice with eligible hosts; a required unavailable choice prevents fallback. */
	selects(item: ItemState, executor: ExecutorState): boolean {
		for (const choice of item.value.placement) {
			const candidates = [...this.executors.values()].filter((state) => this.matches(item, state, choice.engine));
			if (candidates.length > 0) return choice.engine === executor.lease.engineId && candidates.includes(executor);
			if (choice.mode === 'required') return false;
		}
		return false;
	}

	/**
	 * Check location and every ancestor's shared capacity before matching the executor.
	 * Hosts under the same compute boundary spend the same budget, even when their local slots are free.
	 */
	matches(item: ItemState, executor: ExecutorState, engineId: string): boolean {
		const lineage = executor.lineage;
		if (!this.topology.current(lineage) || !placement.matches(item.value.location, lineage)) return false;
		for (const boundary of lineage) {
			if (boundary.capacity === undefined) continue;
			let active = 0;
			for (const host of this.executors.values()) {
				if (
					host.lineage.some((node) => node.id === boundary.id && node.generation === boundary.generation)
				) active += host.active;
			}
			if (active >= boundary.capacity) return false;
		}
		return rejection(
			{
				id: item.value.activityId,
				version: item.value.activityVersion,
				...(item.value.affinity === undefined ? {} : { affinity: item.value.affinity }),
			},
			{ ...executor.lease, active: executor.active, closed: executor.closed, draining: executor.draining },
			engineId,
			this.clock.now().epochNanoseconds,
		) === undefined;
	}

	/** Publish a new claim and increment executor occupancy in one synchronous transition. */
	take(item: ItemState, executor: ExecutorState, duration: Temporal.Duration): ActivityClaimType {
		const claimedAt = this.clock.now();
		const claim = Object.freeze(
			{
				id: uniqueClaim(this.id, this.claimIds),
				itemId: item.id,
				executorId: executor.lease.id,
				attempt: item.attempt + 1,
				value: item.value,
				claimedAt,
				expiresAt: claimedAt.add(duration),
			} satisfies ActivityClaimType,
		);
		item.state = 'claimed';
		item.attempt = claim.attempt;
		item.claim = claim;
		this.claimIds.add(claim.id);
		this.bound(claim.expiresAt);
		executor.active += 1;
		return claim;
	}

	/** Expire elapsed permission before accepting a mutation from this exact claim and executor. */
	claimed(claim: ActivityClaimType): ItemState {
		this.expire();
		const item = this.item(claim.itemId);
		if (item.state !== 'claimed' || item.claim?.id !== claim.id || item.claim.executorId !== claim.executorId) {
			throw new StaleActivityClaimError(claim.itemId, claim.id);
		}
		return item;
	}

	/** Expire old registrations before accepting a lease; the ID and generation must still name a live owner. */
	executor(lease: ExecutorLeaseType): ExecutorState {
		this.expire();
		const state = this.executors.get(lease.id);
		if (state === undefined || state.closed || state.lease.generation !== lease.generation) {
			throw new StaleExecutorError(lease.id);
		}
		return state;
	}

	/** Release executor occupancy while its registration remains addressable, then wake admission and drain waiters. */
	release(item: ItemState): void {
		const executorId = item.claim?.executorId;
		if (executorId !== undefined) {
			const executor = this.executors.get(executorId);
			if (executor !== undefined) executor.active = Math.max(0, executor.active - 1);
		}
		this.wake(this.stateWaiters);
		this.wake(this.claimWaiters);
	}

	/** Fence one registration, requeue its attempts, and release occupancy before removing it from the executor map. */
	revoke(executor: ExecutorState): void {
		if (executor.closed) return;
		executor.closed = true;
		executor.draining = true;
		const key = executorKey(executor.lease.engineId, executor.lease.hostId);
		if (this.current.get(key) === executor) this.current.delete(key);
		for (const item of this.items.values()) {
			if (item.state !== 'claimed' || item.claim?.executorId !== executor.lease.id) continue;
			this.release(item);
			item.state = 'queued';
			this.unclaim(item);
			item.availableAt = this.clock.now();
		}
		// Release claims while their executor is still addressable. Drain retains
		// this state object and must see its active ownership reach zero on revocation.
		this.executors.delete(executor.lease.id);
		this.wake(this.stateWaiters);
		this.wake(this.claimWaiters);
	}

	/** Apply elapsed executor and item leases lazily at state-observation boundaries. */
	expire(): void {
		const now = this.clock.now();
		for (const executor of [...this.executors.values()]) {
			if (!this.topology.current(executor.lineage)) {
				this.revoke(executor);
				continue;
			}
			if (executor.lease.expiresAt !== undefined && temporal.Instant.compare(now, executor.lease.expiresAt) >= 0) {
				this.revoke(executor);
			}
		}
		if (this.expiry === undefined || temporal.Instant.compare(now, this.expiry) < 0) return;
		this.expiry = undefined;
		for (const item of this.items.values()) {
			if (item.state !== 'claimed' || item.claim === undefined) continue;
			if (temporal.Instant.compare(now, item.claim.expiresAt) < 0) {
				this.bound(item.claim.expiresAt);
				continue;
			}
			this.release(item);
			item.state = 'queued';
			this.unclaim(item);
			item.availableAt = now;
		}
	}

	/** Remove terminal-result waiters before resuming them, then allow new claims to observe the freed capacity. */
	settle(item: ItemState): void {
		const waiters = this.resultWaiters.get(item.id);
		if (waiters !== undefined) {
			this.resultWaiters.delete(item.id);
			this.wake(waiters);
		}
		this.wake(this.claimWaiters);
	}

	/** Find a future state boundary relative to the eligibility observation, excluding already-ready foreign work. */
	soonest(observed: Temporal.Instant): Temporal.Instant | undefined {
		let next: Temporal.Instant | undefined;
		for (const item of this.items.values()) {
			const candidate = this.next(item);
			if (
				candidate !== undefined && temporal.Instant.compare(candidate, observed) > 0 &&
				(next === undefined || temporal.Instant.compare(candidate, next) < 0)
			) {
				next = candidate;
			}
		}
		for (const executor of this.executors.values()) {
			const candidate = executor.lease.expiresAt;
			if (
				candidate !== undefined && temporal.Instant.compare(candidate, observed) > 0 &&
				(next === undefined || temporal.Instant.compare(candidate, next) < 0)
			) {
				next = candidate;
			}
		}
		return next;
	}

	/** Return the next time that can change eligibility; terminal items have no future scheduling boundary. */
	next(item: ItemState): Temporal.Instant | undefined {
		if (item.state === 'queued') return item.availableAt;
		if (item.state === 'claimed') return item.claim?.expiresAt;
		return undefined;
	}

	/** Round future fractions up and slice long boundaries into the clock's supported timer range. */
	delay(instant: Temporal.Instant | undefined): number | undefined {
		if (instant === undefined) return undefined;
		const remaining = instant.epochNanoseconds - this.clock.now().epochNanoseconds;
		if (remaining <= 0n) return 0;
		const milliseconds = (remaining + 999_999n) / 1_000_000n;
		return Number(milliseconds > 2_147_483_647n ? 2_147_483_647n : milliseconds);
	}

	/** Look up retained logical identity. Unknown IDs are errors, not empty queue results. */
	item(id: string): ItemState {
		const item = this.items.get(id);
		if (item === undefined) throw new Error(`Unknown activity item ${JSON.stringify(id)}.`);
		return item;
	}

	/** Lower the expiry bound to `instant` when it is earlier. */
	bound(instant: Temporal.Instant): void {
		if (this.expiry === undefined || temporal.Instant.compare(instant, this.expiry) < 0) this.expiry = instant;
	}

	/** End an item's claim, if it has one, and forget its id. */
	unclaim(item: ItemState): void {
		if (item.claim !== undefined) this.claimIds.delete(item.claim.id);
		item.claim = undefined;
	}

	/** Reject new admission and waits after dispatch closure, preserving the owner's close reason. */
	open(): void {
		if (this.closed) throw new DispatchClosedError(this.reason);
	}

	/** Detach each waiter before resolving it, so listener cleanup precedes any resumed caller code. */
	wake(waiters: Set<Waiter>): void {
		for (const waiter of [...waiters]) {
			waiters.delete(waiter);
			waiter.unlink();
			waiter.resolve();
		}
	}
}
export { DispatchState };
