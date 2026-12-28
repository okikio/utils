/**
 * Reuse expensive resources without giving two callers the same exclusive lease. A caller borrows a
 * connection, browser page, or worker handle, then returns its lease after use.
 *
 * The pool owns the values it creates. Its owner closes the pool; callers release individual leases.
 * Resource limits, waiting limits, validation, and acquisition timeouts control different parts of that
 * lifetime.
 *
 * A pool limits local resources. It does not grant permission to run a durable job or coordinate ownership
 * across hosts.
 *
 * @example
 * ```ts
 * import * as context from '@okikio/context';
 * import * as pool from '@okikio/pool';
 * await using ctx = context.create({ id: 'connection-owner' });
 * let opened = 0;
 * await using connections = await pool.create({
 * 	ctx,
 * 	maximum: 2,
 * 	maximumWaiting: 32,
 * 	create: () => ({ id: ++opened }),
 * 	close: () => {},
 * });
 * {
 * 	await using lease = await connections.acquire(ctx);
 * 	console.log(lease.value.id);
 * }
 * console.log(connections.stats().leased);
 * ```
 *
 * @module
 */
import { LeaseBook } from './leases.ts';
import type { Acquisition } from './leases.ts';
import * as telemetry from '@okikio/telemetry/instrument';
import { observe } from '@okikio/telemetry/observe';
import * as context from '@okikio/context';
import type { Context } from '@okikio/context';
import { AsyncDisposableStack } from '@okikio/dispose';

import type { CreateOptions, Lease, Pool, Stats } from './types.ts';
import { PoolAcquireTimeoutError, PoolSelectionError, PoolUnavailableError } from './errors.ts';
import { type Limits, resolve } from './limits.ts';

/**
 * Create a bounded reusable-value pool with explicit ownership and FIFO waiter wakeups.
 *
 * ```text
 * acquire(ctx)
 *    |
 *    +-- idle value -------------------------------> Lease
 *    |
 *    +-- capacity available -> create(value) ------> Lease
 *    |
 *    `-- saturated -> FIFO waiter -> release ------> retry acquire
 *
 * Lease.dispose() -> idle queue or close(value)
 * Lease.invalidate(reason) -> close(value)
 * Pool.drain() -> stop admission -> wait active transitions -> close idle
 * ```
 *
 * The pool owns every created value. A lease only borrows one value until its
 * disposal either returns a healthy value to the pool or closes it.
 */
export async function create<Value>(options: CreateOptions<Value>): Promise<Pool<Value>> {
	const limits = resolve(options);
	const runtime = new Runtime(options, limits);
	await runtime.start();
	return runtime.pool;
}

/**
 * Mutable lifecycle owner behind one immutable public `Pool` facade.
 *
 * Named ownership transitions keep the important races reviewable: creation can
 * finish after cancellation, release can overlap drain, and drain must wait for
 * every transition that can still own a value.
 */
class Runtime<Value> {
	/** Immutable public facade. Mutable lifecycle state stays private to this owner. */
	readonly #pool: Pool<Value>;
	readonly #ownerState: LeaseBook<Value>;
	constructor(options: CreateOptions<Value>, limits: Limits) {
		this.#ownerState = new LeaseBook<Value>(options, limits);
		this.#pool = Object.freeze({
			events: observe(this.#ownerState.events.events),
			acquire: (ctx: Context) => this.acquire(ctx),
			select: (ctx: Context, value: Value) => this.select(ctx, value),
			retire: (value: Value, reason?: unknown) => this.retire(value, reason),
			stats: () => this.stats(),
			values: () => this.values(),
			maintain: () => this.maintain(),
			drain: (reason?: unknown) => this.drain(reason),
			[Symbol.asyncDispose]: () => this.dispose(),
		});
	}

	/** Immutable caller-facing pool facade backed by this runtime owner. */
	get pool(): Pool<Value> {
		return this.#pool;
	}

	/**
	 * Create the configured minimum before the pool becomes observable to callers.
	 *
	 * Startup uses its own child context. If one creation fails, every value that
	 * was already created is closed before the failure escapes.
	 */
	async start(): Promise<void> {
		await using startupCtx = context.child(this.#ownerState.options.ctx, {
			id: `${this.#ownerState.options.ctx.id}:pool-startup`,
		});
		try {
			for (let index = 0; index < this.#ownerState.limits.minimum; index += 1) {
				const value = await this.#ownerState.create(startupCtx);
				try {
					context.check(startupCtx);
				} catch (error) {
					await this.#ownerState.discard(value, error);
				}
				this.#ownerState.reserved.delete(value);
				this.#ownerState.idle.push({ slot: value, returnedAt: this.#ownerState.options.ctx.clock.now() });
			}
		} catch (error) {
			await this.#ownerState.cleanup(error);
		}
	}

	/** Acquire a healthy value or join the FIFO wakeup queue; each wake retries capacity admission. */
	async acquire(ctx: Context): Promise<Lease<Value>> {
		return await telemetry.get(ctx).span('pool.acquire', {}, () => this.#acquire(ctx));
	}
	/** Retain capacity through acquisition and cleanup. Observation does not own the lease or caller cancellation. */
	async #acquire(ctx: Context): Promise<Lease<Value>> {
		this.#ownerState.begin();
		let acquisition: Acquisition | undefined;
		let granted: Lease<Value> | undefined;
		try {
			await using resources = new AsyncDisposableStack();
			acquisition = this.#ownerState.context(ctx, resources);
			// A wakeup only means capacity may have changed. Another caller or a
			// health check can take that capacity, so repeat admission before lending.
			// Waiting here releases the JavaScript event loop, not an existing lease.
			while (true) {
				this.#ownerState.check(acquisition.ctx);
				this.#ownerState.admit();
				if (this.#ownerState.idle.length === 0 && this.#ownerState.owned() >= this.#ownerState.limits.maximum) {
					await this.#ownerState.wait(acquisition.ctx);
					continue;
				}

				await this.#ownerState.expire();
				const reused = await this.#ownerState.take();
				if (reused !== undefined) {
					try {
						this.#ownerState.check(acquisition.ctx);
						this.#ownerState.admit();
					} catch (error) {
						await this.#ownerState.discard(reused, error);
					}
					return granted = this.#ownerState.lease(reused);
				}
				if (this.#ownerState.owned() < this.#ownerState.limits.maximum) {
					const value = await this.#ownerState.create(acquisition.ctx);
					try {
						this.#ownerState.check(acquisition.ctx);
						this.#ownerState.admit();
					} catch (error) {
						await this.#ownerState.discard(value, error);
					}
					return granted = this.#ownerState.lease(value);
				}
				await this.#ownerState.wait(acquisition.ctx);
			}
		} catch (error) {
			let failure = error;
			if (acquisition?.timeout !== undefined && error instanceof context.ContextDeadlineExceededError) {
				failure = new PoolAcquireTimeoutError(acquisition.timeout);
			}
			if (granted !== undefined) {
				// A child cleanup can fail after a lease was prepared but before the
				// caller receives it. Retire that unreachable value before rejecting.
				granted.invalidate(failure);
				await using _release = granted;
				throw failure;
			}
			throw failure;
		} finally {
			this.#ownerState.end();
		}
	}

	/** Exact selection reserves idle ownership before any health-check await. Busy selection never queues. */
	async select(ctx: Context, target: Value): Promise<Lease<Value>> {
		this.#ownerState.begin();
		let granted: Lease<Value> | undefined;
		try {
			this.#ownerState.check(ctx);
			this.#ownerState.admit();
			await this.#ownerState.expire();
			this.#unique(target);
			const index = this.#ownerState.idle.findIndex((entry) => Object.is(entry.slot.value, target));
			if (index < 0) {
				const slot = [...this.#ownerState.leased.keys(), ...this.#ownerState.reserved].find((slot) =>
					Object.is(slot.value, target)
				);
				const busy = slot && !slot.retired;
				throw new PoolSelectionError(busy ? 'busy' : 'missing');
			}
			const slot = this.#ownerState.idle.splice(index, 1)[0]!.slot;
			this.#ownerState.reserved.add(slot);
			try {
				if (
					this.#ownerState.rotated(slot, this.#ownerState.options.ctx.clock.now()) ||
					!await this.#ownerState.healthy(slot)
				) {
					await this.#ownerState.discard(slot, new PoolSelectionError('missing'));
				}
				this.#ownerState.check(ctx);
				this.#ownerState.admit();
				if (this.#ownerState.rotated(slot, this.#ownerState.options.ctx.clock.now())) {
					throw new PoolSelectionError('missing');
				}
			} catch (error) {
				if (!slot.closing) await this.#ownerState.discard(slot, error);
				throw error;
			}
			return granted = this.#ownerState.lease(slot);
		} catch (error) {
			if (granted) {
				granted.invalidate(error);
				await granted[Symbol.asyncDispose]();
			}
			throw error;
		} finally {
			this.#ownerState.end();
		}
	}

	/** Value identity is only addressable when it denotes one slot; equal primitive or reused object values are ambiguous. */
	#unique(target: Value): void {
		const matches = [
			...this.#ownerState.idle.map((entry) => entry.slot),
			...this.#ownerState.leased.keys(),
			...this.#ownerState.reserved,
		]
			.filter((slot) => Object.is(slot.value, target));
		if (matches.length > 1) throw new TypeError('Exact pool selection requires a unique value identity.');
	}

	/** Mark even a health-check/return slot before awaiting; that transition must observe retirement before reuse. */
	retire(target: Value, reason?: unknown): Promise<void> {
		this.#unique(target);
		const slot = [
			...this.#ownerState.idle.map((entry) => entry.slot),
			...this.#ownerState.leased.keys(),
			...this.#ownerState.reserved,
		]
			.find((slot) => Object.is(slot.value, target));
		if (!slot) return Promise.reject(new PoolSelectionError('missing'));
		if (slot.retirement) return slot.retirement.promise;
		slot.retirement = Promise.withResolvers<void>();
		// A borrower may close first; keep the public rejection while avoiding an unobserved internal receipt.
		void slot.retirement.promise.catch(() => {});
		slot.retired = true;
		const leased = this.#ownerState.leased.get(slot);
		if (leased) this.#ownerState.invalidate(leased, reason);
		const index = this.#ownerState.idle.findIndex((entry) => entry.slot === slot);
		if (index >= 0) {
			this.#ownerState.idle.splice(index, 1);
			this.#ownerState.reserved.add(slot);
			this.#ownerState.begin();
			void this.#ownerState.close(slot, reason).catch(() => {}).finally(() => this.#ownerState.end());
		} else if (slot.closing) {
			void slot.closing.then(slot.retirement.resolve, slot.retirement.reject);
		}
		return slot.retirement.promise;
	}

	/** Do not expose a factory result before the pool has recorded ownership; provider discovery relies on this boundary. */
	values(): readonly Value[] {
		return Object.freeze(
			[
				...this.#ownerState.idle.map((entry) => entry.slot),
				...this.#ownerState.leased.keys(),
				...this.#ownerState.reserved,
			]
				.map((slot) => slot.value),
		);
	}

	/** Return an immutable snapshot of current pool occupancy and waiter pressure. */
	stats(): Stats {
		return Object.freeze({
			state: this.#ownerState.state,
			minimum: this.#ownerState.limits.minimum,
			maximum: this.#ownerState.limits.maximum,
			maximumWaiting: this.#ownerState.limits.maximumWaiting,
			idle: this.#ownerState.idle.length,
			leased: this.#ownerState.leased.size,
			creating: this.#ownerState.creating,
			waiting: this.#ownerState.waiters.length,
		});
	}

	/** Retire idle values; idle-age expiry preserves minimum, while absolute-age rotation may go below it. */
	async maintain(): Promise<void> {
		this.#ownerState.begin();
		try {
			this.#ownerState.admit();
			await this.#ownerState.expire();
		} finally {
			this.#ownerState.end();
		}
	}

	/**
	 * Stop admission and wait until no pool-owned transition can still produce or retain a value.
	 *
	 * Drain closes retained idle values immediately, but it remains pending while
	 * leases, creations, health checks, release cleanup, or other active pool
	 * operations can still change ownership.
	 */
	async drain(reason?: unknown): Promise<void> {
		if (this.#ownerState.state === 'disposed') {
			this.#ownerState.throwFailures();
			return;
		}
		if (this.#ownerState.drain === undefined) {
			// Publish the shared barrier before notifying observers: an observer can
			// reenter drain without creating another shutdown owner. Idle closure is
			// itself an owned transition, even after the idle array has been emptied.
			this.#ownerState.drain = new Promise<void>((resolve) => this.#ownerState.resolve = resolve);
			this.#ownerState.begin();
			this.#ownerState.state = 'draining';
			this.#ownerState.reason = reason;
			this.#ownerState.events.emit(Object.freeze({ type: 'draining', ...(reason === undefined ? {} : { reason }) }));
			this.#ownerState.rejectAll(new PoolUnavailableError('draining', reason));
			try {
				const values = this.#ownerState.idle.splice(0).map((entry) => entry.slot);
				await Promise.allSettled(values.map((value) => this.#ownerState.close(value, reason)));
			} finally {
				this.#ownerState.end();
			}
		}
		await this.#ownerState.drain;
		this.#ownerState.throwFailures();
	}

	/** Publish one complete shutdown before drain observers or cleanup can reenter disposal. */
	dispose(): Promise<void> {
		if (this.#ownerState.disposal !== undefined) return this.#ownerState.disposal;
		const completion = Promise.withResolvers<void>();
		this.#ownerState.disposal = completion.promise;
		void this.#dispose().then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/** Join the owner context, then notify and release observers, retaining every shutdown failure. */
	async #dispose(): Promise<void> {
		await using resources = new AsyncDisposableStack();
		resources.use(this.#ownerState.events);
		resources.defer(() => this.#ownerState.events.emit(Object.freeze({ type: 'disposed' })));
		resources.use(this.#ownerState.owner);
		try {
			await this.drain('Pool was disposed.');
		} finally {
			this.#ownerState.state = 'disposed';
		}
	}
}

export type { CreateOptions, Event, Lease, Pool, Stats } from './types.ts';

/**
 * Borrow a resource for one callback and release it before the returned promise
 * settles. For example, query a database with the connection in the callback
 * and return the rows. Keep the connection inside the callback so other callers
 * can use it after release.
 *
 * If the query fails, the connection can still be healthy. Call
 * lease.invalidate(reason) when the connection itself is unusable. If both the
 * callback and release fail, SuppressedError carries both errors.
 */
export async function withLease<Value, Output>(
	pool: Pool<Value>,
	ctx: Context,
	action: (value: Value, lease: Lease<Value>) => Output | PromiseLike<Output>,
): Promise<Output> {
	await using lease = await pool.acquire(ctx);
	return await action(lease.value, lease);
}

export { PoolAcquireTimeoutError, PoolSelectionError, PoolUnavailableError, PoolWaitLimitError } from './errors.ts';

export { nonNegativeDuration, nonNegativeInteger, positiveDuration, positiveInteger } from './limits.ts';
