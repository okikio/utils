/**
 * Durable activity dispatch contracts and the process-local reference store.
 *
 * A dispatch owner retains logical activity items, executor registrations,
 * temporary attempt leases, placement decisions, and terminal results. Workflow
 * schedulers and activity executors can therefore run in different hosts while
 * sharing one storage implementation.
 *
 * @module
 */
import { DispatchState } from './dispatch-state.ts';
import {
	executorKey,
	type ExecutorState,
	type ItemState,
	nonNegativeDuration,
	reject,
	terminal,
	unique,
	wait,
} from './dispatch-wait.ts';
import { temporal } from '@okikio/duration/temporal';
import * as context from '@okikio/context';
import * as record from '@okikio/collection/record';
import { freeze as freezeAffinity } from './affinity.ts';
import * as assert from './assert.ts';
import * as compute from './compute.ts';
import * as placement from './placement.ts';
import * as durable from './durable.ts';
import type {
	ActivityAddOptions,
	ActivityClaimOptions,
	ActivityClaimType,
	ActivityDispatch,
	ActivityDispatchStatsType,
	ActivityItemReference,
	ActivityJobResultType,
	ActivityJobType,
	ActivityRetryOptions,
	ExecutorJoinOptions,
	ExecutorLeaseType,
	HistoryValueType,
	MemoryDispatchOptions,
} from './types.ts';
import { DispatchCapacityError, DispatchClosedError } from './errors.ts';
export { rejection } from './affinity.ts';
export type { PlacementActivityType, PlacementHostType, PlacementReasonType } from './affinity.ts';

export type {
	ActivityAddOptions,
	ActivityClaimOptions,
	ActivityClaimType,
	ActivityDispatch,
	ActivityDispatchStatsType,
	ActivityItemReference,
	ActivityJobResultType,
	ActivityJobType,
	ActivityRetryOptions,
	ComputeType,
	EngineAffinityType,
	ExecutorActivityType,
	ExecutorJoinOptions,
	ExecutorLeaseType,
	HistoryFailureOccurrenceType,
	HistoryValueType,
	MemoryDispatchOptions,
} from './types.ts';

/**
 * Create a bounded process-local activity dispatch owner.
 *
 * The implementation exercises the same item, registration, placement, lease,
 * and stale-completion contract required from SQL, OPFS, or remote adapters.
 * Process exit still loses every record.
 */
export function memory(options: MemoryDispatchOptions = {}): ActivityDispatch {
	return new Runtime(options).dispatch;
}

/** Mutable process-local owner behind the immutable dispatch facade. */
class Runtime {
	readonly #dispatch: ActivityDispatch;
	readonly #ownerState: DispatchState;
	constructor(options: MemoryDispatchOptions) {
		this.#ownerState = new DispatchState(options);
		this.#dispatch = Object.freeze(
			{
				add: (ctx, value, addOptions) => this.#add(ctx, value, addOptions),
				result: (ctx, ref) => this.#result(ctx, ref),
				cancel: (ctx, ref, reason) => this.#cancel(ctx, ref, reason),
				join: (ctx, joinOptions) => this.#join(ctx, joinOptions),
				renewExecutor: (ctx, lease, duration) => this.#renewExecutor(ctx, lease, duration),
				resize: (ctx, lease, capacity) => this.#resize(ctx, lease, capacity),
				drain: (ctx, lease) => this.#drain(ctx, lease),
				leave: (ctx, lease) => this.#leave(ctx, lease),
				claim: (ctx, lease, claimOptions) => this.#claim(ctx, lease, claimOptions),
				watch: (ctx, claim) => this.#watch(ctx, claim),
				renew: (ctx, claim, duration) => this.#renew(ctx, claim, duration),
				complete: (ctx, claim, result) => this.#complete(ctx, claim, result),
				retry: (ctx, claim, retryOptions) => this.#retry(ctx, claim, retryOptions),
				stats: () => this.#stats(),
				close: (reason) => this.#close(reason),
				[Symbol.asyncDispose]: () => this.#close('Activity dispatch was disposed.'),
			} satisfies ActivityDispatch,
		);
	}

	/** Return the stable public view; its methods keep the state owner as their receiver. */
	get dispatch(): ActivityDispatch {
		return this.#dispatch;
	}

	/** Retain a detached logical item once per key; duplicates reuse the existing item even after terminal completion. */
	async #add(
		ctx: context.Context,
		value: ActivityJobType,
		options: ActivityAddOptions,
	): Promise<ActivityItemReference> {
		context.check(ctx);
		this.#ownerState.open();
		record.assert(options, 'activity add options');
		assert.id(options.key, 'activity item key');
		const existing = this.#ownerState.keys.get(options.key);
		if (existing !== undefined) return Object.freeze({ id: existing } satisfies ActivityItemReference);
		if (this.#ownerState.unfinished >= this.#ownerState.capacity) {
			throw new DispatchCapacityError(this.#ownerState.capacity);
		}
		const id = unique(this.#ownerState.id, this.#ownerState.items);
		const snapshot = durable.snapshot({
			...value,
			...(value.location === undefined ? {} : { location: placement.SelectionSchema.parse(value.location) }),
		}, 'activity item') as unknown as ActivityJobType;
		const item: ItemState = {
			id,
			key: options.key,
			value: snapshot,
			order: this.#ownerState.order++,
			state: 'queued',
			attempt: 0,
			availableAt: this.#ownerState.clock.now(),
		};
		this.#ownerState.items.set(id, item);
		this.#ownerState.unfinished += 1;
		this.#ownerState.keys.set(options.key, id);
		this.#ownerState.wake(this.#ownerState.claimWaiters);
		return Object.freeze({ id } satisfies ActivityItemReference);
	}

	/** Recheck stored terminal state after each mutation or future lease boundary; ready work requires an executor, not a polling spin. */
	async #result(ctx: context.Context, ref: ActivityItemReference): Promise<ActivityJobResultType> {
		while (true) {
			context.check(ctx);
			const observed = this.#ownerState.clock.now();
			this.#ownerState.expire();
			const item = this.#ownerState.item(ref.id);
			if (terminal(item)) return item.result!;
			this.#ownerState.open();
			let waiters = this.#ownerState.resultWaiters.get(item.id);
			if (waiters === undefined) {
				waiters = new Set();
				this.#ownerState.resultWaiters.set(item.id, waiters);
			}
			const next = this.#ownerState.next(item);
			// Already-ready queued work needs an executor mutation, not zero-delay polling.
			const scheduledLater = next !== undefined && temporal.Instant.compare(next, observed) > 0;
			const future = scheduledLater ? next : undefined;
			await wait(ctx, waiters, this.#ownerState.clock, this.#ownerState.delay(future));
		}
	}

	/** Save cancellation and release occupancy before waking result consumers; remote work must stop cooperatively. */
	async #cancel(ctx: context.Context, ref: ActivityItemReference, reason?: HistoryValueType): Promise<void> {
		context.check(ctx);
		const item = this.#ownerState.item(ref.id);
		if (terminal(item)) return;
		this.#ownerState.release(item);
		item.state = 'cancelled';
		this.#ownerState.unfinished -= 1;
		this.#ownerState.unclaim(item);
		item.result = Object.freeze(
			{
				type: 'cancelled',
				reason: reason === undefined
					? Object.freeze({ kind: 'undefined' })
					: durable.snapshot(reason, 'activity cancellation') as unknown as HistoryValueType,
			} satisfies ActivityJobResultType,
		);
		this.#ownerState.settle(item);
	}

	/** Replace the prior engine/host generation and return a detached advertised capability lease. */
	async #join(ctx: context.Context, options: ExecutorJoinOptions): Promise<ExecutorLeaseType> {
		context.check(ctx);
		this.#ownerState.open();
		record.assert(options, 'executor join options');
		assert.id(options.engineId, 'executor engine');
		assert.id(options.hostId, 'executor host');
		assert.positive(options.capacity, 'executor capacity');
		assert.positive(options.protocolVersion, 'executor protocolVersion');
		if (options.activities.length === 0) throw new TypeError('Executor must advertise at least one activity.');
		const advertised = durable.snapshot(
			options.activities,
			'executor activities',
		) as unknown as ExecutorJoinOptions['activities'];
		const activities = Object.freeze(advertised.map((activity) => {
			assert.id(activity.id, 'executor activity');
			assert.id(activity.version, 'executor activity version');
			return Object.freeze({ id: activity.id, version: activity.version });
		}));
		const affinity = options.affinity === undefined ? undefined : freezeAffinity(options.affinity, 'executor affinity');
		const computeValue = options.compute === undefined ? undefined : compute.freeze(options.compute);
		const duration = options.duration === undefined
			? undefined
			: assert.duration(options.duration, 'executor lease duration');
		const lineage = placement.path(computeValue);
		this.#ownerState.topology.register(lineage);
		this.#ownerState.expire();
		const key = executorKey(options.engineId, options.hostId);
		const previous = this.#ownerState.current.get(key);
		if (previous !== undefined) this.#ownerState.revoke(previous);
		const generation = (this.#ownerState.generations.get(key) ?? 0) + 1;
		this.#ownerState.generations.set(key, generation);
		const lease = Object.freeze(
			{
				id: unique(this.#ownerState.id, this.#ownerState.executors),
				engineId: options.engineId,
				hostId: options.hostId,
				generation,
				protocolVersion: options.protocolVersion,
				activities,
				...(affinity === undefined ? {} : { affinity }),
				...(computeValue === undefined ? {} : { compute: computeValue }),
				capacity: options.capacity,
				...(duration === undefined ? {} : { expiresAt: this.#ownerState.clock.now().add(duration) }),
			} satisfies ExecutorLeaseType,
		);
		const state: ExecutorState = { lease, lineage, active: 0, draining: false, closed: false };
		this.#ownerState.executors.set(lease.id, state);
		this.#ownerState.current.set(key, state);
		this.#ownerState.wake(this.#ownerState.claimWaiters);
		return lease;
	}

	/** Extend a current executor registration. Expiry and generation checks run before changing its deadline. */
	async #renewExecutor(
		ctx: context.Context,
		lease: ExecutorLeaseType,
		duration: Temporal.Duration | Temporal.DurationLike | string,
	): Promise<ExecutorLeaseType> {
		context.check(ctx);
		const state = this.#ownerState.executor(lease);
		state.lease = Object.freeze(
			{
				...state.lease,
				expiresAt: this.#ownerState.clock.now().add(assert.duration(duration, 'executor lease renewal duration')),
			} satisfies ExecutorLeaseType,
		);
		return state.lease;
	}

	/** Change future admission capacity without revoking already active attempts, then wake waiting claimers. */
	async #resize(ctx: context.Context, lease: ExecutorLeaseType, capacity: number): Promise<ExecutorLeaseType> {
		context.check(ctx);
		const state = this.#ownerState.executor(lease);
		state.lease = Object.freeze(
			{ ...state.lease, capacity: assert.positive(capacity, 'executor capacity') } satisfies ExecutorLeaseType,
		);
		this.#ownerState.wake(this.#ownerState.claimWaiters);
		return state.lease;
	}

	/** Stop admission to this executor and wait until completion or expiry releases all active attempts. */
	async #drain(ctx: context.Context, lease: ExecutorLeaseType): Promise<void> {
		const state = this.#ownerState.executor(lease);
		state.draining = true;
		this.#ownerState.wake(this.#ownerState.claimWaiters);
		while (state.active > 0) {
			context.check(ctx);
			const observed = this.#ownerState.clock.now();
			this.#ownerState.expire();
			if (state.active === 0) break;
			await wait(
				ctx,
				this.#ownerState.stateWaiters,
				this.#ownerState.clock,
				this.#ownerState.delay(this.#ownerState.soonest(observed)),
			);
			this.#ownerState.expire();
		}
	}

	/** Remove an executor only after its active attempts have drained; leaving cannot abandon occupied slots. */
	async #leave(ctx: context.Context, lease: ExecutorLeaseType): Promise<void> {
		context.check(ctx);
		const state = this.#ownerState.executor(lease);
		if (state.active > 0) throw new Error('Executor must drain active attempts before leaving.');
		this.#ownerState.revoke(state);
	}

	/** Expire stale permission, filter placement and FIFO order, then reserve no more than this executor can own. */
	async #claim(
		ctx: context.Context,
		lease: ExecutorLeaseType,
		options: ActivityClaimOptions,
	): Promise<readonly ActivityClaimType[]> {
		const limit = assert.positive(options.limit ?? 1, 'activity claim limit');
		const duration = assert.duration(options.duration, 'activity claim duration');
		while (true) {
			context.check(ctx);
			this.#ownerState.open();
			const observed = this.#ownerState.clock.now();
			this.#ownerState.expire();
			const executor = this.#ownerState.executor(lease);
			if (executor.draining) return Object.freeze([]);
			const available = Math.max(0, executor.lease.capacity - executor.active);
			const ready = [...this.#ownerState.items.values()]
				.filter((item) => item.state === 'queued' && temporal.Instant.compare(item.availableAt, observed) <= 0)
				.sort((left, right) => left.order - right.order);
			const claims: ActivityClaimType[] = [];
			for (const item of ready) {
				if (claims.length >= Math.min(limit, available)) break;
				// Re-evaluate ancestor budgets after each synchronous reservation.
				if (this.#ownerState.selects(item, executor)) claims.push(this.#ownerState.take(item, executor, duration));
			}
			if (claims.length > 0) return Object.freeze(claims);
			if (options.wait !== true) return Object.freeze([]);
			await wait(
				ctx,
				this.#ownerState.claimWaiters,
				this.#ownerState.clock,
				this.#ownerState.delay(this.#ownerState.soonest(observed)),
			);
		}
	}

	/** Extend this exact live attempt; a replaced or expired claim cannot regain permission by renewing. */
	async #renew(
		ctx: context.Context,
		claim: ActivityClaimType,
		duration: Temporal.Duration | Temporal.DurationLike | string,
	): Promise<ActivityClaimType> {
		context.check(ctx);
		const item = this.#ownerState.claimed(claim);
		const renewed = Object.freeze(
			{
				...claim,
				expiresAt: this.#ownerState.clock.now().add(assert.duration(duration, 'activity claim renewal duration')),
			} satisfies ActivityClaimType,
		);
		item.claim = renewed;
		this.#ownerState.bound(renewed.expiresAt);
		return renewed;
	}

	/** Observe cancellation or replacement of this exact attempt; notification only requests another authoritative state check. */
	async #watch(ctx: context.Context, claim: ActivityClaimType): Promise<'cancelled' | 'lost'> {
		while (true) {
			context.check(ctx);
			this.#ownerState.expire();
			const item = this.#ownerState.item(claim.itemId);
			if (item.state === 'cancelled') return 'cancelled';
			if (item.state !== 'claimed' || item.claim?.id !== claim.id || item.claim.executorId !== claim.executorId) {
				return 'lost';
			}
			await wait(
				ctx,
				this.#ownerState.stateWaiters,
				this.#ownerState.clock,
				this.#ownerState.delay(this.#ownerState.next(item)),
			);
		}
	}

	/** Snapshot the result before releasing occupancy, then publish one terminal answer to waiting callers. */
	async #complete(ctx: context.Context, claim: ActivityClaimType, result: ActivityJobResultType): Promise<void> {
		context.check(ctx);
		const item = this.#ownerState.claimed(claim);
		const snapshot = durable.snapshot(result, 'activity result') as unknown as ActivityJobResultType;
		this.#ownerState.release(item);
		item.state = snapshot.type === 'cancelled' ? 'cancelled' : 'completed';
		this.#ownerState.unfinished -= 1;
		this.#ownerState.unclaim(item);
		item.result = snapshot;
		this.#ownerState.settle(item);
	}

	/** Release this attempt and requeue the same logical item, preserving its identity through the delay. */
	async #retry(ctx: context.Context, claim: ActivityClaimType, options: ActivityRetryOptions = {}): Promise<void> {
		context.check(ctx);
		const item = this.#ownerState.claimed(claim);
		this.#ownerState.release(item);
		item.state = 'queued';
		this.#ownerState.unclaim(item);
		item.availableAt = this.#ownerState.clock.now().add(
			nonNegativeDuration(options.delay ?? 'PT0S', 'activity retry delay'),
		);
		this.#ownerState.wake(this.#ownerState.claimWaiters);
	}

	/** Apply elapsed lease boundaries before counting current queue states. Retained terminal items count separately. */
	async #stats(): Promise<ActivityDispatchStatsType> {
		this.#ownerState.expire();
		let queued = 0;
		let claimed = 0;
		let completed = 0;
		let cancelled = 0;
		for (const item of this.#ownerState.items.values()) {
			if (item.state === 'queued') queued += 1;
			else if (item.state === 'claimed') claimed += 1;
			else if (item.state === 'completed') completed += 1;
			else cancelled += 1;
		}
		return Object.freeze(
			{
				queued,
				claimed,
				completed,
				cancelled,
				executors: this.#ownerState.executors.size,
				waitingClaims: this.#ownerState.claimWaiters.size,
				waitingResults: [...this.#ownerState.resultWaiters.values()].reduce(
					(total, waiters) => total + waiters.size,
					0,
				),
			} satisfies ActivityDispatchStatsType,
		);
	}

	/** Reject pending waits once. Closing local dispatch does not prove that external work stopped. */
	async #close(reason?: unknown): Promise<void> {
		if (this.#ownerState.closed) return;
		this.#ownerState.closed = true;
		this.#ownerState.reason = reason;
		const error = new DispatchClosedError(reason);
		reject(this.#ownerState.claimWaiters, error);
		reject(this.#ownerState.stateWaiters, error);
		for (const waiters of this.#ownerState.resultWaiters.values()) reject(waiters, error);
		this.#ownerState.resultWaiters.clear();
	}
}

export { DispatchCapacityError, DispatchClosedError, StaleActivityClaimError, StaleExecutorError } from './errors.ts';
