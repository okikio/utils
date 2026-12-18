import { EventBus } from '@okikio/observables/events';
import * as context from '@okikio/context';
import * as duration from '@okikio/duration';
import { type Temporal } from '@okikio/duration/temporal';
import type { Context, Owned } from '@okikio/context';
import { AsyncDisposableStack, SuppressedError } from '@okikio/dispose';
import type { CreateOptions, Event, Lease } from './types.ts';
import { PoolUnavailableError, PoolWaitLimitError } from './errors.ts';
import { type Limits } from './limits.ts';

/** Identity of one acquisition, independent from its possibly equal or undefined value. */
interface Slot<Value> {
	/** Provider value owned by this acquisition only. */
	readonly value: Value;
	/** Owning clock instant after provider creation completed, independent from idle return time. */
	readonly createdAt: Temporal.Instant;
	/** Granted leases, incremented only when ownership is transferred to a borrower. */
	uses: number;
	/** Retirement stops reuse immediately but capacity remains owned through close. */
	retired?: boolean;
	/** Published before invoking close so reentrant retirement joins the same receipt. */
	closing?: Promise<void>;
	/** Settles after physical close, including failure; created only for explicit retirement. */
	retirement?: ReturnType<typeof Promise.withResolvers<void>>;
}

/** One reusable acquisition retained after its previous lease returned it. */
interface Idle<Value> {
	/** Stable acquisition identity retained through health checks, leases and cleanup. */
	readonly slot: Slot<Value>;
	/** Time when the previous lease returned the value to idle ownership. */
	readonly returnedAt: Temporal.Instant;
}

/** One FIFO acquisition continuation blocked while the pool is at capacity. */
interface Waiter {
	/** Resume the acquisition after a state change can make progress possible. */
	readonly resolve: () => void;
	/** Reject the acquisition when cancellation or pool shutdown ends the wait. */
	readonly reject: (reason: unknown) => void;
	/** Remove the waiter's abort listener before the continuation is released. */
	readonly unlink: () => void;
}

/** Mutable ownership state retained behind one immutable public lease. */
interface LeaseState {
	/** Whether the borrower marked the value unsafe to reuse. */
	invalid: boolean;
	/** Optional invalidation reason passed to provider cleanup. */
	reason?: unknown;
	/** Whether this lease has already completed its one release transition. */
	released: boolean;
	/** Shared completion keeps repeated disposal joined to the original return or close. */
	completion?: Promise<void>;
}

/** Acquisition-scoped child context and its owned cleanup path. */
interface Acquisition {
	/** Context passed to provider creation and pool wait checks. */
	readonly ctx: Context;
	/** Normalized timeout used to map a deadline failure into the pool error type. */
	readonly timeout?: Temporal.Duration;
}
/** Own lease transitions and drain barriers behind the public facade. */
class LeaseBook<Value> {
	/** Caller-owned provider behavior and parent context borrowed for this pool. */
	readonly options: CreateOptions<Value>;
	/** Validated capacity and timing policy captured before provider work begins. */
	readonly limits: Limits;
	/** Child context that owns the complete pool lifetime after startup. */
	readonly owner: Owned;
	/** Lifecycle event bus disposed with the pool. */
	readonly events = new EventBus<Event>();
	/** Reusable values currently retained by the pool. */
	readonly idle: Idle<Value>[] = [];
	/** Values temporarily borrowed by live leases. */
	readonly leased = new Map<Slot<Value>, LeaseState>();
	/** Values in health, creation or close transitions still reserve capacity until ownership transfers. */
	readonly reserved = new Set<Slot<Value>>();
	/** FIFO acquisitions blocked because the pool cannot currently make progress. */
	readonly waiters: Waiter[] = [];
	/** Cleanup failures retained so drain cannot falsely report successful shutdown. */
	readonly failures: unknown[] = [];
	/** Provider creations that may still produce a pool-owned value. */
	creating = 0;
	/** Async transitions that can still inspect, return, create, or close a value. */
	operations = 0;
	/** Current admission and ownership state. */
	state: 'active' | 'draining' | 'disposed' = 'active';
	/** Reason supplied when drain or disposal stopped new admission. */
	reason: unknown;
	/** Shared drain barrier used by concurrent drain/dispose callers. */
	drain: Promise<void> | undefined;
	/** Complete shutdown, including context and event cleanup, shared before any observer can reenter. */
	disposal: Promise<void> | undefined;
	/** Resolver released only after every pool-owned transition has settled. */
	resolve: (() => void) | undefined;
	constructor(options: CreateOptions<Value>, limits: Limits) {
		this.options = options;
		this.limits = limits;
		this.owner = context.child(options.ctx, { id: `${options.ctx.id}:pool` });
	}

	/** Register each child with the acquisition scope before another clock or deadline operation can fail. */
	context(ctx: Context, resources: AsyncDisposableStack): Acquisition {
		const borrowed = resources.use(context.child(this.owner, {
			id: ctx.id,
			signal: ctx.signal,
			deadline: ctx.deadline,
			clock: ctx.clock,
		}));
		const timeout = this.limits.acquireTimeout;
		const selected = timeout === undefined
			? borrowed
			: resources.use(context.deadline(borrowed, borrowed.clock.now().add(timeout)));
		return Object.freeze({
			ctx: selected,
			...(timeout === undefined ? {} : { timeout }),
		});
	}

	/** Reject cancellation/deadline before a pool action can transfer or create ownership. */
	check(ctx: Context): void {
		if (ctx.signal.aborted) throw ctx.signal.reason ?? new context.ContextCancelledError();
		context.check(ctx);
	}

	/** Reject new work after drain has stopped admission. */
	admit(): void {
		if (this.state === 'active') return;
		throw new PoolUnavailableError(this.state, this.reason);
	}

	/** Count every owned value, including asynchronous health, return and close transitions. */
	owned(): number {
		return this.idle.length + this.leased.size + this.creating + this.reserved.size;
	}

	/** Create one provider value while keeping drain aware of in-flight ownership. */
	async create(ctx: Context): Promise<Slot<Value>> {
		this.creating += 1;
		this.events.emit(Object.freeze({ type: 'creating' }));
		try {
			const created = await this.options.create(ctx);
			const value: Slot<Value> = { value: created, createdAt: this.options.ctx.clock.now(), uses: 0 };
			this.reserved.add(value);
			this.events.emit(Object.freeze({ type: 'created' }));
			return value;
		} finally {
			this.creating -= 1;
			this.settle();
		}
	}

	/** Reserve each removed idle value against capacity until health checking transfers or closes it. */
	async take(): Promise<Slot<Value> | undefined> {
		while (this.idle.length > 0) {
			const entry = this.idle.shift()!;
			this.reserved.add(entry.slot);
			if (
				!this.rotated(entry.slot, this.options.ctx.clock.now()) && await this.healthy(entry.slot) &&
				!this.rotated(entry.slot, this.options.ctx.clock.now())
			) {
				return entry.slot;
			}
			await this.close(entry.slot, 'Pool health check failed.');
		}
		return undefined;
	}

	/** Create one immutable lease whose disposal performs exactly one return-or-close transition. */
	lease(value: Slot<Value>): Lease<Value> {
		const acquiredAt = this.options.ctx.clock.now();
		const state: LeaseState = { invalid: false, released: false };
		this.reserved.delete(value);
		value.uses++;
		this.leased.set(value, state);
		this.events.emit(Object.freeze({ type: 'acquired', acquiredAt: acquiredAt.toString() }));

		return Object.freeze({
			value: value.value,
			acquiredAt,
			get invalid() {
				return state.invalid;
			},
			invalidate: (reason?: unknown) => this.invalidate(state, reason),
			[Symbol.asyncDispose]: () => this.release(value, state),
		});
	}

	/** Mark one live lease invalid without closing it before the borrower releases ownership. */
	invalidate(state: LeaseState, reason?: unknown): void {
		if (state.released || state.invalid) return;
		state.invalid = true;
		state.reason = reason;
		this.events.emit(Object.freeze({ type: 'invalidated', ...(reason === undefined ? {} : { reason }) }));
	}

	/** Publish the lease's one return transition so repeated disposal joins in-flight provider cleanup. */
	release(value: Slot<Value>, lease: LeaseState): Promise<void> {
		if (lease.completion !== undefined) return lease.completion;
		const completion = Promise.withResolvers<void>();
		lease.completion = completion.promise;
		lease.released = true;
		void this.return(value, lease).then(completion.resolve, completion.reject);
		return completion.promise;
	}

	/** Return a released healthy value to idle ownership or close it before waking the next waiter. */
	async return(value: Slot<Value>, lease: LeaseState): Promise<void> {
		this.begin();
		// Keep the returned value counted while reset and health checks await I/O.
		// Otherwise another acquire could open a replacement above maximum.
		this.reserved.add(value);
		this.leased.delete(value);
		let reusable = false;
		let closing = false;
		let releaseFailed = false;
		let releaseFailure: unknown;
		try {
			reusable = !lease.invalid && this.state === 'active' && !this.rotated(value, this.options.ctx.clock.now());
			if (reusable && this.options.reset !== undefined) {
				try {
					await this.options.reset(value.value);
				} catch (failure) {
					// The failed reset still owns a value. Retire it before releasing capacity or reporting failure.
					reusable = false;
					closing = true;
					await this.discard(value, failure);
				}
			}
			reusable = reusable && this.state === 'active' && await this.healthy(value);
			// Drain can begin while the provider checks health. A healthy value must
			// still be closed when its owner has stopped admitting reusable values.
			reusable = reusable && this.state === 'active' && !this.rotated(value, this.options.ctx.clock.now());
			if (reusable && this.idle.length < this.limits.maximumIdle) {
				this.idle.push({ slot: value, returnedAt: this.options.ctx.clock.now() });
			} else {
				reusable = false;
				closing = true;
				await this.close(value, lease.reason ?? this.reason);
			}
		} catch (error) {
			releaseFailed = true;
			releaseFailure = error;
			// Provider-close failures are retained by their single cleanup owner.
			// Preserve another release failure without counting that close twice.
			if (!closing) this.failures.push(error);
		} finally {
			this.reserved.delete(value);
			this.events.emit(Object.freeze({ type: 'released', reusable }));
			this.wake();
			this.end();
		}
		if (releaseFailed) throw releaseFailure;
	}

	/** Rotation excludes active borrowers; every return/reuse checks the creation clock and granted-use count. */
	rotated(value: Slot<Value>, now: Temporal.Instant): boolean {
		return value.retired === true ||
			(this.limits.maximumUses !== undefined && value.uses >= this.limits.maximumUses) ||
			(this.limits.maximumAge !== undefined &&
				duration.compare(value.createdAt.until(now), this.limits.maximumAge) >= 0);
	}

	/** Treat provider health-check exceptions as an unhealthy reusable value. */
	async healthy(value: Slot<Value>): Promise<boolean> {
		if (this.options.check === undefined) return true;
		try {
			return await this.options.check(value.value);
		} catch {
			return false;
		}
	}

	/** Close one pool-owned value, retaining each cleanup failure once for shutdown. */
	close(value: Slot<Value>, reason?: unknown): Promise<void> {
		if (value.closing) return value.closing;
		const done = Promise.withResolvers<void>();
		value.closing = done.promise;
		void (async () => {
			try {
				await this.options.close(value.value, reason);
			} catch (error) {
				this.failures.push(error);
				throw error;
			} finally {
				this.reserved.delete(value);
				this.events.emit(Object.freeze({ type: 'closed-value', ...(reason === undefined ? {} : { reason }) }));
				this.wake();
			}
		})().then(() => {
			value.retirement?.resolve();
			done.resolve();
		}, (error: unknown) => {
			value.retirement?.reject(error);
			done.reject(error);
		});
		return done.promise;
	}

	/** Close a value created after its acquisition became invalid, preserving primary and cleanup failures. */
	async discard(value: Slot<Value>, primaryFailure: unknown): Promise<never> {
		try {
			await this.close(value, primaryFailure);
		} catch (closeFailure) {
			throw new SuppressedError(closeFailure, primaryFailure, 'Pool acquisition and cleanup failed.');
		}
		throw primaryFailure;
	}

	/** Retire absolute-age/use rotations unconditionally; apply the minimum floor only to idle-age expiry. */
	async expire(): Promise<void> {
		if (
			(this.limits.maximumIdleAge === undefined && this.limits.maximumAge === undefined) || this.idle.length === 0
		) return;
		const now = this.options.ctx.clock.now();
		const retained: Idle<Value>[] = [];
		const expired: Slot<Value>[] = [];
		for (const entry of this.idle) {
			const age = entry.returnedAt.until(now);
			if (
				this.rotated(entry.slot, now) || (this.limits.maximumIdleAge !== undefined &&
					duration.compare(age, this.limits.maximumIdleAge) >= 0 &&
					this.idle.length - expired.length > this.limits.minimum)
			) {
				this.reserved.add(entry.slot);
				expired.push(entry.slot);
			} else {
				retained.push(entry);
			}
		}
		this.idle.splice(0, this.idle.length, ...retained);
		const settled = await Promise.allSettled(expired.map((value) => this.close(value, 'Pool idle timeout elapsed.')));
		const failures = settled
			.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
			.map((result) => result.reason);
		if (failures.length > 0) {
			throw new AggregateError(failures, 'One or more expired pooled values could not be closed.');
		}
	}

	/** Block one acquisition without transferring value ownership to the waiter. */
	wait(ctx: Context): Promise<void> {
		if (this.waiters.length >= this.limits.maximumWaiting) {
			return Promise.reject(new PoolWaitLimitError(this.limits.maximumWaiting));
		}
		return new Promise<void>((resolve, reject) => {
			const abort = () => {
				const index = this.waiters.indexOf(waiter);
				if (index >= 0) this.waiters.splice(index, 1);
				reject(ctx.signal.reason ?? new context.ContextCancelledError());
			};
			const unlink = () => ctx.signal.removeEventListener('abort', abort);
			const waiter: Waiter = { resolve, reject, unlink };
			if (ctx.signal.aborted) {
				reject(ctx.signal.reason ?? new context.ContextCancelledError());
				return;
			}
			this.waiters.push(waiter);
			ctx.signal.addEventListener('abort', abort, { once: true });
		});
	}

	/** Wake the oldest waiter after release or cleanup may have made capacity available. */
	wake(): void {
		const waiter = this.waiters.shift();
		if (waiter === undefined) return;
		waiter.unlink();
		waiter.resolve();
	}

	/** Reject every waiter when drain makes future acquisition impossible. */
	rejectAll(reason: unknown): void {
		while (this.waiters.length > 0) {
			const waiter = this.waiters.shift()!;
			waiter.unlink();
			waiter.reject(reason);
		}
	}

	/** Record one async transition that can still affect pool ownership. */
	begin(): void {
		this.operations += 1;
	}

	/** Finish one async ownership transition and re-evaluate the drain barrier. */
	end(): void {
		this.operations -= 1;
		if (this.operations < 0) throw new Error('Pool active-operation count became negative.');
		this.settle();
	}

	/** Release the drain barrier only when no lease, creation, or async ownership transition remains. */
	settle(): void {
		if (this.state !== 'draining' || this.leased.size > 0 || this.creating > 0 || this.operations > 0) return;
		this.resolve?.();
		this.resolve = undefined;
	}

	/** Surface retained provider-close failures instead of reporting a clean drain. */
	throwFailures(): void {
		if (this.failures.length === 0) return;
		throw new AggregateError([...this.failures], 'One or more pooled values could not be closed.');
	}

	/** Release partially initialized values and runtime resources after startup fails. */
	async cleanup(primaryFailure: unknown): Promise<never> {
		await using resources = new AsyncDisposableStack();
		resources.use(this.events);
		resources.use(this.owner);
		this.state = 'draining';
		const settled = await Promise.allSettled(
			this.idle.splice(0).map((entry) => this.close(entry.slot, primaryFailure)),
		);
		const closeFailures = settled
			.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
			.map((result) => result.reason);
		if (closeFailures.length > 0) {
			throw new AggregateError([primaryFailure, ...closeFailures], 'Pool startup and cleanup failed.');
		}
		throw primaryFailure;
	}
}
export { LeaseBook };

export type { Acquisition, Idle, LeaseState, Slot, Waiter };
