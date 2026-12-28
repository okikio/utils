/**
 * Give queued work an expiring claim and fenced completion. Removing an item from an array loses it when a worker dies; leaving it in place without a claim permits concurrent duplicate ownership.
 *
 * Start with local() for one item at a time in memory. Use fifo(store) for an existing queue, then use explicit claims for multiple executors, priority or expiry recovery. Renewal extends an attempt; completion must present the exact live claim. Expired claims can be recovered and stale owners cannot replace the result. memory() loses all state when the process exits. A storage adapter must make admission, claiming and fenced completion atomic for durable or distributed work.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as queue from '@okikio/scheduler/queue';
 * const clock = new context.TestClock();
 * await using ctx = context.create({ id: 'queue-owner', clock });
 * await using jobs = queue.memory<string, string>({ clock });
 * const ref = await jobs.add(ctx, 'resize asset');
 * const [claim] = await jobs.claim(ctx, { owner: 'worker-a', duration: { seconds: 30 } });
 * if (claim === undefined) throw new Error('No work was available.');
 * await jobs.complete(ctx, claim, claim.value.toUpperCase());
 * console.log(await jobs.result(ctx, ref));
 * ```
 *
 * @module
 */
import { QueueState } from './ownership.ts';
import {
	assertKey,
	assertOwner,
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
	uniqueId,
} from './ordering.ts';
import { temporal } from '@okikio/duration/temporal';
import { observe } from '@okikio/telemetry/observe';
import * as context from '@okikio/context';
import type { Context } from '@okikio/context';
import type { Encoded as EncodedFailure } from '@okikio/result/failure';

import { cursor, inspection, position, pruneLimit } from './policy.ts';
import type {
	MemoryQueueOptions,
	Queue,
	QueueAddOptions,
	QueueClaim,
	QueueClaimOptions,
	QueueInspectOptions,
	QueuePageType,
	QueuePruneOptions,
	QueueRedriveOptions,
	QueueReference,
	QueueRetryOptions,
	QueueStats,
} from './types.ts';
import {
	QueueCapacityError,
	QueueClosedError,
	QueueItemCancelledError,
	QueueItemFailedError,
	QueueItemNotFoundError,
} from './errors.ts';

import { fifo } from './fifo.ts';
export { fifo };

/**
 * Create a process-local queue that implements the same ownership contract as durable adapters.
 *
 * State stays in local process memory.
 * Ownership rules match the stronger queue model that durable adapters must
 * also follow.
 *
 * Each worker receives a claim with an owner, an attempt number, and an expiry
 * time.
 * Later mutations must prove that the claim still owns the item.
 *
 * Three identities stay separate:
 * - item identity: the stable reference returned from `add()`;
 * - claim identity: the temporary lease returned from `claim()`;
 * - terminal outcome: completed output, encoded failure, or cancellation.
 *
 * One caller can add work.
 * Another caller can process work.
 * A third caller can wait for the final result.
 * No caller needs shared mutable state.
 *
 * ```text
 * add(input)
 *    |
 *    v
 * ready --claim(owner, lease)--> claimed
 *   ^                              |
 *   |                              +-- complete(output) --> completed
 *   |                              +-- fail(failure) -----> failed
 *   |                              +-- cancel(reason) ----> cancelled
 *   `---------- retry(delay) <-----+
 *
 * expired claim -> ready for a new owner
 * stale owner   -> completion is rejected
 * ```
 *
 * The memory queue keeps claim identity, expiry, and stale-owner rules that
 * durable adapters also need.
 */
export function memory<Input, Output>(options: MemoryQueueOptions = {}): Queue<Input, Output> {
	return new Runtime<Input, Output>(options).queue;
}

/**
 * Open an in-memory FIFO queue for one item at a time. Its view owns the queue.
 * Pass the clock to both layers so delayed work and waits share one timeline.
 * Use fifo(store) to supply storage or memory(options) for batched claims.
 */
export function local<Input, Output>(options: MemoryQueueOptions = {}): import('./types.ts').FifoQueue<Input, Output> {
	return fifo(memory<Input, Output>(options), options.clock ? { clock: options.clock } : {});
}

/**
 * Mutable process-local owner behind one immutable `Queue` facade.
 *
 * One runtime owns all logical item records, temporary claim authority, and
 * blocked waiters. Keeping those transitions on named methods makes the two
 * important checks visible: terminal item state is retained for lookup, while a
 * claim may mutate an item only while its exact claim id and owner still match.
 */
class Runtime<Input, Output> {
	/** Immutable caller-facing queue facade. */
	readonly #queue: Queue<Input, Output>;
	readonly #ownerState: QueueState<Input, Output>;
	constructor(options: MemoryQueueOptions) {
		this.#ownerState = new QueueState<Input, Output>(options);
		this.#queue = Object.freeze({
			events: observe(this.#ownerState.events, { onError: options.onObserverError }),
			add: (ctx: Context, input: Input, addOptions?: QueueAddOptions) => this.#add(ctx, input, addOptions),
			claim: (ctx: Context, claimOptions?: QueueClaimOptions) => this.#claim(ctx, claimOptions),
			wait: (ctx: Context, ref: QueueReference) => this.#wait(ctx, ref),
			complete: (ctx: Context, claim: QueueClaim<Input>, output: Output) => this.#complete(ctx, claim, output),
			fail: (ctx: Context, claim: QueueClaim<Input>, failure: EncodedFailure) => this.#fail(ctx, claim, failure),
			retry: (ctx: Context, claim: QueueClaim<Input>, retryOptions?: QueueRetryOptions) =>
				this.#retry(ctx, claim, retryOptions),
			cancel: (ctx: Context, owner: QueueReference | QueueClaim<Input>, reason?: unknown) =>
				this.#cancel(ctx, owner, reason),
			result: (ctx: Context, ref: QueueReference) => this.#result(ctx, ref),
			renew: (ctx: Context, claim: QueueClaim<Input>, duration: Temporal.Duration | Temporal.DurationLike | string) =>
				this.#renew(ctx, claim, duration),
			stats: async () => this.#stats(),
			inspect: async (options: QueueInspectOptions) => this.#inspect(options),
			redrive: (ctx: Context, ref: QueueReference, options: QueueRedriveOptions) => this.#redrive(ctx, ref, options),
			prune: async (options?: QueuePruneOptions) => this.#ownerState.prune(pruneLimit(options?.limit)),
			close: (reason?: unknown) => this.#close(reason),
			[Symbol.asyncDispose]: () => this.#close('Queue was disposed.'),
		});
	}

	/** Immutable queue facade backed by this runtime owner. */
	get queue(): Queue<Input, Output> {
		return this.#queue;
	}

	/** Admit one logical item after idempotency and active-capacity checks. */
	async #add(
		ctx: Context,
		input: Input,
		options: QueueAddOptions = {},
		redrivenFrom?: string,
	): Promise<QueueReference> {
		context.check(ctx);
		this.#ownerState.open();
		this.#ownerState.prune(1000);
		if (options.key !== undefined) {
			assertKey(options.key);
			const existingId = this.#ownerState.keys.get(options.key);
			if (existingId !== undefined) {
				if (redrivenFrom !== undefined && this.#ownerState.items.get(existingId)?.redrivenFrom !== redrivenFrom) {
					throw new TypeError('Redrive key belongs to another logical item.');
				}
				return Object.freeze({ id: existingId });
			}
		}
		if (this.#ownerState.active() >= this.#ownerState.capacity) throw new QueueCapacityError(this.#ownerState.capacity);
		const id = uniqueId(this.#ownerState.id, this.#ownerState.items);
		const item: Item<Input, Output> = {
			id,
			...(options.key === undefined ? {} : { key: options.key }),
			input,
			order: this.#ownerState.order++,
			...(redrivenFrom === undefined ? {} : { redrivenFrom }),
			state: 'queued',
			priority: integer(options.priority ?? 0, 'queue priority'),
			availableAt: options.availableAt ?? this.#ownerState.clock.now(),
			attempt: 0,
		};
		this.#ownerState.items.set(id, item);
		this.#ownerState.positions.set(item.order, item);
		this.#ownerState.activeCount += 1;
		if (item.key !== undefined) this.#ownerState.keys.set(item.key, id);
		this.#ownerState.emit(
			Object.freeze({ type: 'added', itemId: id, ...(item.key === undefined ? {} : { key: item.key }) }),
		);
		this.#ownerState.wake();
		return Object.freeze({ id });
	}

	/** Retained terminal source is read synchronously before add atomically records the copy. */
	async #redrive(ctx: Context, ref: QueueReference, options: QueueRedriveOptions): Promise<QueueReference> {
		context.check(ctx);
		this.#ownerState.open();
		assertKey(options.key);
		const source = this.#ownerState.items.get(ref.id);
		if (!source) throw new QueueItemNotFoundError(ref.id);
		if (source.state !== 'failed' && source.state !== 'cancelled') {
			throw new TypeError('Redrive requires a retained failed or cancelled item.');
		}
		return await this.#add(ctx, source.input, { key: options.key, priority: source.priority }, source.id);
	}
	/** Scan admission positions, including pruned holes, without sorting or exposing payloads. */
	#inspect(options: QueueInspectOptions): QueuePageType {
		inspection(options);
		this.#ownerState.open();
		const [start, end] = options.cursor === undefined
			? [-1n, BigInt(this.#ownerState.order - 1)]
			: position(options.cursor, this.#ownerState.inspectionId, options.state);
		// Wire positions are one-based so an empty queue and the initial sentinel are representable.
		let after = options.cursor === undefined ? 0 : Number(start);
		const through = options.cursor === undefined ? Number(end + 1n) : Number(end);
		if (!Number.isSafeInteger(after) || !Number.isSafeInteger(through) || through > this.#ownerState.order) {
			throw new TypeError('Invalid queue inspection cursor.');
		}
		const entries = [];
		let scanned = 0;
		while (after < through && scanned < options.maximumScanned && entries.length < options.limit) {
			const item = this.#ownerState.positions.get(after++);
			scanned++;
			if (item && (options.state === undefined || item.state === options.state)) {
				entries.push(
					Object.freeze({
						id: item.id,
						state: item.state,
						priority: item.priority,
						attempt: item.attempt,
						...(item.redrivenFrom === undefined ? {} : { redrivenFrom: item.redrivenFrom }),
					}),
				);
			}
		}
		return Object.freeze({
			entries: Object.freeze(entries),
			scanned,
			...(after < through
				? { cursor: cursor(this.#ownerState.inspectionId, options.state, String(after), String(through)) }
				: {}),
		});
	}

	/**
	 * Claim eligible work in deterministic priority/FIFO order.
	 *
	 * Waiting never transfers ownership. Each wake re-runs expiry and eligibility
	 * checks, so a caller cannot rely on stale state observed before suspension.
	 */
	async #claim(ctx: Context, options: QueueClaimOptions = {}): Promise<readonly QueueClaim<Input>[]> {
		const owner = options.owner ?? ctx.id;
		assertOwner(owner);
		const limit = positiveInteger(options.limit ?? 1, 'claim limit');
		if (options.ref !== undefined && limit !== 1) throw new TypeError('A specific queue ref claim limit must be 1.');
		const duration = positiveDuration(options.duration ?? this.#ownerState.duration, 'claim duration');
		while (true) {
			context.check(ctx);
			this.#ownerState.open();
			this.#ownerState.expire();
			const now = this.#ownerState.clock.now();
			const candidates = options.ref === undefined
				? this.#ownerState.items.values()
				: [this.#ownerState.item(options.ref.id)];
			const available = first(candidates, now, limit);
			if (available.length > 0) {
				return Object.freeze(available.map((item) => this.#ownerState.take(item, owner, duration)));
			}
			if (options.ref !== undefined) {
				const item = this.#ownerState.item(options.ref.id);
				if (terminal(item)) return Object.freeze([]);
			}
			if (options.wait !== true) return Object.freeze([]);
			const wakeAt = options.ref === undefined
				? this.#ownerState.soonest()
				: this.#ownerState.next(this.#ownerState.item(options.ref.id));
			await this.#ownerState.change(
				ctx,
				this.#ownerState.claimWaiters,
				wakeAt === undefined ? undefined : millisecondsUntil(wakeAt, this.#ownerState.clock.now()),
			);
		}
	}

	/** Wait for one exact item to become claimable or terminal without taking ownership. */
	async #wait(ctx: Context, ref: QueueReference): Promise<'claimable' | 'terminal'> {
		while (true) {
			context.check(ctx);
			this.#ownerState.open();
			this.#ownerState.expire();
			const item = this.#ownerState.item(ref.id);
			if (terminal(item)) return 'terminal';
			const now = this.#ownerState.clock.now();
			if (item.state === 'queued' && temporal.Instant.compare(item.availableAt, now) <= 0) return 'claimable';
			const wakeAt = this.#ownerState.next(item);
			await this.#ownerState.change(
				ctx,
				this.#ownerState.claimWaiters,
				wakeAt === undefined ? undefined : millisecondsUntil(wakeAt, this.#ownerState.clock.now()),
			);
		}
	}

	/** Commit successful output only while the supplied claim still owns the item. */
	async #complete(ctx: Context, claim: QueueClaim<Input>, output: Output): Promise<void> {
		context.check(ctx);
		const item = this.#ownerState.claimed(claim);
		item.state = 'completed';
		item.output = output;
		this.#ownerState.release(item);
		this.#ownerState.emit(Object.freeze({ type: 'completed', itemId: item.id, claimId: claim.id }));
		this.#ownerState.settle(item);
		this.#ownerState.wake();
	}

	/** Commit an encoded failure only while the supplied claim still owns the item. */
	async #fail(ctx: Context, claim: QueueClaim<Input>, failure: EncodedFailure): Promise<void> {
		context.check(ctx);
		const item = this.#ownerState.claimed(claim);
		item.state = 'failed';
		item.failure = Object.freeze({ ...failure });
		this.#ownerState.release(item);
		this.#ownerState.emit(Object.freeze({ type: 'failed', itemId: item.id, claimId: claim.id, failureId: failure.id }));
		this.#ownerState.settle(item);
		this.#ownerState.wake();
	}

	/** Return the current claim to queued state while preserving logical item identity. */
	async #retry(ctx: Context, claim: QueueClaim<Input>, options: QueueRetryOptions = {}): Promise<void> {
		context.check(ctx);
		if (options.availableAt !== undefined && options.delay !== undefined) {
			throw new TypeError('Queue retry accepts either availableAt or delay, not both.');
		}
		const item = this.#ownerState.claimed(claim);
		const now = this.#ownerState.clock.now();
		const delay = nonNegativeDuration(options.delay ?? 'PT0S', 'retry delay');
		const availableAt = options.availableAt ?? now.add(delay);
		const priority = options.priority === undefined ? item.priority : integer(options.priority, 'queue priority');
		item.state = 'queued';
		this.#ownerState.release(item);
		item.availableAt = availableAt;
		item.priority = priority;
		this.#ownerState.emit(
			Object.freeze({ type: 'retried', itemId: item.id, claimId: claim.id, availableAt: item.availableAt.toString() }),
		);
		this.#ownerState.wake();
	}

	/** Cancel one logical item using producer authority or one still-live consumer claim. */
	async #cancel(ctx: Context, owner: QueueReference | QueueClaim<Input>, reason?: unknown): Promise<void> {
		context.check(ctx);
		const item = 'itemId' in owner ? this.#ownerState.claimed(owner) : this.#ownerState.item(owner.id);
		if (item.state === 'cancelled' || item.state === 'completed' || item.state === 'failed') return;
		item.state = 'cancelled';
		this.#ownerState.release(item);
		item.cancellation = reason;
		this.#ownerState.emit(Object.freeze({ type: 'cancelled', itemId: item.id }));
		this.#ownerState.settle(item);
		this.#ownerState.wake();
	}

	/** Wait for terminal output without acquiring or extending consumer ownership. */
	async #result(ctx: Context, ref: QueueReference): Promise<Output> {
		context.check(ctx);
		const item = this.#ownerState.item(ref.id);
		while (true) {
			context.check(ctx);
			if (item.state === 'completed') return item.output as Output;
			if (item.state === 'failed') throw new QueueItemFailedError(item.id, item.failure!);
			if (item.state === 'cancelled') throw new QueueItemCancelledError(item.id, item.cancellation);
			if (this.#ownerState.closed) throw new QueueClosedError(this.#ownerState.reason);
			let waiters = this.#ownerState.resultWaiters.get(item.id);
			if (waiters === undefined) {
				waiters = new Set();
				this.#ownerState.resultWaiters.set(item.id, waiters);
			}
			try {
				await this.#ownerState.change(ctx, waiters);
			} finally {
				if (waiters.size === 0) this.#ownerState.resultWaiters.delete(item.id);
			}
		}
	}

	/** Extend one live claim without changing its claim id or attempt number. */
	async #renew(
		ctx: Context,
		claim: QueueClaim<Input>,
		duration: Temporal.Duration | Temporal.DurationLike | string,
	): Promise<QueueClaim<Input>> {
		context.check(ctx);
		const item = this.#ownerState.claimed(claim);
		const renewed = Object.freeze({
			...claim,
			expiresAt: this.#ownerState.clock.now().add(positiveDuration(duration, 'claim renewal duration')),
		});
		item.claim = renewed;
		this.#ownerState.bound(renewed.expiresAt);
		this.#ownerState.emit(
			Object.freeze({ type: 'renewed', itemId: item.id, claimId: claim.id, expiresAt: renewed.expiresAt.toString() }),
		);
		return renewed;
	}

	/** Snapshot item states and blocked-waiter pressure after expiring stale claims. */
	#stats(): QueueStats {
		this.#ownerState.expire();
		const counts: Record<ItemState, number> = { queued: 0, claimed: 0, completed: 0, failed: 0, cancelled: 0 };
		for (const item of this.#ownerState.items.values()) counts[item.state] += 1;
		return Object.freeze({
			...counts,
			waitingClaims: this.#ownerState.claimWaiters.size,
			waitingResults: [...this.#ownerState.resultWaiters.values()].reduce((total, waiters) => total + waiters.size, 0),
		});
	}

	/** Permanently stop admission and reject every waiter that can no longer make progress. */
	async #close(reason?: unknown): Promise<void> {
		if (this.#ownerState.closed) return;
		this.#ownerState.closed = true;
		this.#ownerState.reason = reason;
		const error = new QueueClosedError(reason);
		rejectWaiters(this.#ownerState.claimWaiters, error);
		for (const waiters of this.#ownerState.resultWaiters.values()) rejectWaiters(waiters, error);
		this.#ownerState.resultWaiters.clear();
		this.#ownerState.emit(Object.freeze({ type: 'closed' }));
		const dispose = (this.#ownerState.events as { [Symbol.dispose]?: () => void })[Symbol.dispose];
		try {
			dispose?.call(this.#ownerState.events);
		} catch { /* Observer completion cannot reopen or fail queue closure. */ }
	}
}

export type {
	Context,
	EncodedFailure,
	FifoQueue,
	FifoQueueOptions,
	MemoryQueueOptions,
	Queue,
	QueueAddOptions,
	QueueClaim,
	QueueClaimHandle,
	QueueClaimOptions,
	QueueEntryType,
	QueueEventType,
	QueueInspectOptions,
	QueuePageType,
	QueuePruneOptions,
	QueuePruneResult,
	QueueRedriveOptions,
	QueueReference,
	QueueRetentionOptions,
	QueueRetryOptions,
	QueueStateType,
	QueueStats,
	QueueTakeOptions,
	QueueWaitStateType,
} from './types.ts';

export {
	QueueCapacityError,
	QueueClosedError,
	QueueItemCancelledError,
	QueueItemFailedError,
	QueueItemNotFoundError,
	QueueWaitCapacityError,
	StaleClaimError,
} from './errors.ts';
