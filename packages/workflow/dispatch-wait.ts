import { temporal } from '@okikio/duration/temporal';
import * as context from '@okikio/context';
import * as assert from './assert.ts';
import * as placement from './placement.ts';
import type { ActivityClaimType, ActivityJobResultType, ActivityJobType, ExecutorLeaseType } from './types.ts';

/** Lifecycle states used to distinguish pending work from terminal results. */
type ItemStatus = 'queued' | 'claimed' | 'completed' | 'cancelled';

/** Mutable state for one logical activity item. */
interface ItemState {
	readonly id: string;
	readonly key: string;
	readonly value: ActivityJobType;
	readonly order: number;
	state: ItemStatus;
	attempt: number;
	availableAt: Temporal.Instant;
	claim?: ActivityClaimType;
	result?: ActivityJobResultType;
}

/** Mutable state for one executor generation. */
interface ExecutorState {
	/** Validated immutable registration path reused during matching; generations remain authority-checked. */
	readonly lineage: readonly placement.BoundaryType[];
	lease: ExecutorLeaseType;
	active: number;
	draining: boolean;
	closed: boolean;
}

/** One blocked dispatch caller. */
interface Waiter {
	readonly resolve: () => void;
	readonly reject: (reason: unknown) => void;
	readonly unlink: () => void;
}

/** Return whether one activity item can no longer create another attempt. */
function terminal(item: ItemState): boolean {
	return item.state === 'completed' || item.state === 'cancelled';
}

/** Build a stable host-generation key without constraining compute topology. */
function executorKey(engineId: string, hostId: string): string {
	return `${engineId}\u0000${hostId}`;
}

/** Create one collision-free identifier from a caller-provided source. */
function unique<Value>(create: () => string, values: ReadonlyMap<string, Value>): string {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const id = create();
		assert.id(id, 'dispatch');
		if (!values.has(id)) return id;
	}
	throw new Error('Activity dispatch ID source produced too many collisions.');
}

/** Create one collision-free claim identity across live activity attempts. */
function uniqueClaim(create: () => string, active: ReadonlySet<string>): string {
	for (let attempt = 0; attempt < 100; attempt += 1) {
		const id = create();
		assert.id(id, 'activity claim');
		if (!active.has(id)) return id;
	}
	throw new Error('Activity dispatch claim ID source produced too many collisions.');
}

/**
 * Suspend until a dispatch mutation, cancellation, or lease boundary can change state.
 *
 * Each wait owns its timer. Unlink cancels and the returned operation joins that
 * timer on every settlement without canceling the borrowed caller context. The
 * outer operation rechecks absolute state after each bounded timer slice.
 */
function wait(ctx: context.Context, waiters: Set<Waiter>, clock: context.Clock, delay?: number): Promise<void> {
	let timerTask: Promise<void> | undefined;
	const pending = new Promise<void>((resolve, rejectValue) => {
		const timer = delay === undefined ? undefined : new AbortController();
		const unlink = () => {
			ctx.signal.removeEventListener('abort', abort);
			timer?.abort();
		};
		const settle = (action: () => void) => {
			if (!waiters.delete(waiter)) return;
			unlink();
			action();
		};
		const abort = () => settle(() => rejectValue(ctx.signal.reason));
		const waiter: Waiter = { resolve, reject: rejectValue, unlink };
		if (ctx.signal.aborted) {
			rejectValue(ctx.signal.reason);
			return;
		}
		waiters.add(waiter);
		ctx.signal.addEventListener('abort', abort, { once: true });
		if (timer !== undefined) {
			try {
				timerTask = clock.sleep(delay!, timer.signal).then(
					() => settle(resolve),
					(reason) => settle(() => rejectValue(reason)),
				);
			} catch (reason) {
				settle(() => rejectValue(reason));
			}
		}
	});
	return timerTask === undefined ? pending : pending.finally(() => timerTask);
}

/** Reject every waiter when the dispatch owner can no longer make progress. */
function reject(waiters: Set<Waiter>, reason: unknown): void {
	for (const waiter of [...waiters]) {
		waiters.delete(waiter);
		waiter.unlink();
		waiter.reject(reason);
	}
}

/** Validate a retry delay that may be zero. */
function nonNegativeDuration(
	value: Temporal.Duration | Temporal.DurationLike | string,
	label: string,
): Temporal.Duration {
	const duration = temporal.Duration.from(value);
	if (duration.sign < 0) throw new TypeError(`${label} must not be negative.`);
	return duration;
}
export {
	executorKey,
	type ExecutorState,
	type ItemState,
	type ItemStatus,
	nonNegativeDuration,
	reject,
	terminal,
	unique,
	uniqueClaim,
	wait,
	type Waiter,
};
