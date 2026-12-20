/** Coordinate ordered child startup, replacement and joined shutdown. @module */
import { check } from '@okikio/context';
import type { Context } from '@okikio/context';
import { EventBus } from '@okikio/observables/events';
import type { Observable } from '@okikio/observables/observable';

/** A child can be a local worker, a thread, a supervised command or another tree. */
export interface Child {
	/** Resolve when work has ended. Failed means the owner could not confirm cleanup. */
	readonly closed: Promise<Exit>;
	/** Stop accepting work and join owned cleanup, including after an unexpected exit. */
	stop(reason?: unknown): Promise<void>;
}

/** Terminal receipt for a child or tree. Exhaustion means its restart budget ended. */
export interface Exit {
	/** Only failed requires the parent to halt instead of starting a replacement. */
	readonly status: 'stopped' | 'exhausted' | 'failed';
	/** Original exit, failure, or requested shutdown reason. */
	readonly reason: unknown;
}

/** A slot in startup order. Every start creates a fresh generation. */
export interface Entry {
	/** Unique name within the branch, used to identify a broken startup contract. */
	readonly id: string;
	/** Transfer a ready child, or reject after releasing anything acquired during startup. */
	start(signal: AbortSignal): Child | PromiseLike<Child>;
}

/** Recover one child, the entire branch, or the failed child and its later siblings. */
export type Strategy = 'one_for_one' | 'one_for_all' | 'rest_for_one';

/** Bound coordinated recovery per branch using the owner context's clock. */
export interface Options {
	/** Default one_for_one. */
	readonly strategy?: Strategy;
	/** Number of recovery rounds allowed in a sliding window. Default 3. */
	readonly maximumRestarts?: number;
	/** Sliding window in milliseconds. Default 5000. */
	readonly withinMs?: number;
	/** Wait after joining the affected children and before starting new ones. Default 0. */
	readonly backoffMs?: number;
}

/** Current tree phase. Observe events to wait for the branch to become ready again. */
export type Phase = 'starting' | 'ready' | 'restarting' | Exit['status'];

/** Own a nested branch and join its children on disposal. */
export interface Tree extends Child, AsyncDisposable {
	/** First successful startup of the whole branch. */
	readonly ready: Promise<void>;
	/** Current state, including before observers subscribe. */
	readonly phase: Phase;
	/** Phase changes in order. Completion is owned by closed. */
	readonly events: Observable<Phase>;
}

interface Slot {
	readonly child: Child;
	exit?: Exit;
}

/**
 * Start in declaration order and stop affected children in reverse order before
 * replacing any of them. A child that closes on its own is always eligible for
 * recovery. Stop and transfer are serialized, so a child returned after
 * cancellation is joined before the tree closes. The factory signal cancels
 * startup. After transfer, stop owns the child's lifetime.
 *
 * @example Restart an index together with the consumer that depends on it
 * ```ts
 * await using branch = tree.create(ctx, [
 *   { id: 'index', start: startIndex },
 *   { id: 'consumer', start: startConsumer },
 * ], { strategy: 'rest_for_one', maximumRestarts: 2, withinMs: 1000 });
 * await branch.ready;
 * ```
 */
export function create(ctx: Context, children: readonly Entry[], options: Options = {}): Tree {
	check(ctx);
	const { strategy = 'one_for_one', maximumRestarts = 3, withinMs = 5000, backoffMs = 0 } = options;
	if (
		!['one_for_one', 'one_for_all', 'rest_for_one'].includes(strategy) ||
		!Number.isSafeInteger(maximumRestarts) || maximumRestarts < 0 ||
		!Number.isSafeInteger(withinMs) || withinMs < 1 ||
		!Number.isSafeInteger(backoffMs) || backoffMs < 0
	) throw new RangeError('Invalid supervision tree restart policy.');
	const entries = children.map(({ id, start }) => ({ id, start }));
	const names = new Set(entries.map(({ id }) => id));
	if (
		entries.length === 0 || names.size !== entries.length ||
		entries.some(({ id, start }) => !id.trim() || typeof start !== 'function')
	) {
		throw new TypeError('Supply children with distinct non-empty IDs and start functions.');
	}

	const slots: (Slot | undefined)[] = Array.from(entries, () => undefined);
	const exited = new Set<number>();
	const controller = new AbortController();
	const ready = Promise.withResolvers<void>();
	void ready.promise.catch(() => {});
	const terminal = Promise.withResolvers<Exit>();
	const bus = new EventBus<Phase>();
	let wake = Promise.withResolvers<void>();
	let phase: Phase = 'starting';
	let stopping: Promise<void> | undefined;
	let stopReason: unknown;
	const restarts: number[] = [];
	let time = -Infinity;

	function publish(next: Phase): void {
		phase = next;
		bus.emit(next);
	}

	function stop(reason?: unknown): Promise<void> {
		if (stopping) return stopping;
		stopReason = reason;
		stopping = terminal.promise.then((exit) => {
			if (exit.status === 'failed') throw exit.reason;
		});
		controller.abort(reason);
		wake.resolve();
		return stopping;
	}

	const abort = () => void stop(ctx.signal.reason).catch(() => {});
	ctx.signal.addEventListener('abort', abort, { once: true });
	if (ctx.signal.aborted) abort();

	/** Retire in reverse order. Try all affected children even if an earlier stop fails. */
	async function retire(indices: readonly number[], reason: unknown): Promise<unknown[]> {
		const errors: unknown[] = [];
		for (const index of indices.toReversed()) {
			const slot = slots[index];
			if (!slot) continue;
			// Expected exits from retired children cannot schedule another recovery round.
			slots[index] = undefined;
			exited.delete(index);
			try {
				await slot.child.stop(reason);
				const exit = await slot.child.closed;
				if (exit.status === 'failed') throw exit.reason;
			} catch (error) {
				errors.push(error);
			}
		}
		return errors;
	}

	/** Attach the exit observer before the next factory can acquire a resource. */
	async function start(index: number): Promise<void> {
		const child = await entries[index]!.start(controller.signal);
		const slot: Slot = { child };
		slots[index] = slot;
		const ended = (exit: Exit): void => {
			if (slots[index] !== slot) return;
			slot.exit = exit;
			exited.add(index);
			wake.resolve();
		};
		void child.closed.then(ended, (reason: unknown) => ended({ status: 'failed', reason }));
	}

	const indices = entries.map((_entry, index) => index);

	async function run(): Promise<void> {
		let outcome: Exit = { status: 'stopped', reason: undefined };
		try {
			while (!stopping) {
				let failedStart: number | undefined;
				let reason: unknown;
				for (const index of indices) {
					if (stopping || exited.size) break;
					if (slots[index]) continue;
					try {
						await start(index);
					} catch (cause) {
						failedStart = index;
						reason = new Error(`Could not start supervised child "${entries[index]!.id}".`, { cause });
						break;
					}
				}
				if (stopping) break;
				const lost = [...exited];
				const failed = lost.map((index) => slots[index]!.exit!).find((exit) => exit.status === 'failed');
				if (failed) throw failed.reason;
				if (failedStart !== undefined) lost.push(failedStart);
				if (lost.length === 0) {
					wake = Promise.withResolvers<void>();
					publish('ready');
					ready.resolve();
					await wake.promise;
					continue;
				}
				lost.sort((a, b) => a - b);
				if (failedStart === undefined) reason = slots[lost[0]!]!.exit!.reason;
				// A wall clock correction must never make a previous restart young again.
				time = Math.max(time, ctx.clock.now().epochMilliseconds);
				while (restarts.length && restarts[0]! <= time - withinMs) restarts.shift();
				if (restarts.length >= maximumRestarts) {
					outcome = { status: 'exhausted', reason };
					break;
				}
				restarts.push(time);
				publish('restarting');
				if (stopping) break;
				const affected = strategy === 'one_for_one'
					? lost
					: strategy === 'one_for_all'
					? indices
					: indices.slice(lost[0]!);
				const errors = await retire(affected, reason);
				if (errors.length) throw new AggregateError(errors, 'Could not join a supervised child.');
				if (backoffMs && !stopping) {
					try {
						await ctx.clock.sleep(backoffMs, controller.signal);
					} catch (error) {
						if (!stopping) throw error;
					}
				}
			}
		} catch (reason) {
			outcome = { status: 'failed', reason };
		}
		if (stopping && outcome.status === 'stopped') outcome = { status: 'stopped', reason: stopReason };
		const errors = await retire(indices, outcome.reason);
		if (errors.length) {
			if (outcome.status === 'failed') errors.unshift(outcome.reason);
			outcome = { status: 'failed', reason: new AggregateError(errors, 'Could not shut down the supervision tree.') };
		}
		ctx.signal.removeEventListener('abort', abort);
		ready.reject(outcome.reason);
		publish(outcome.status);
		bus.close();
		terminal.resolve(Object.freeze(outcome));
	}
	void Promise.resolve().then(run);
	return Object.freeze({
		ready: ready.promise,
		closed: terminal.promise,
		get phase() {
			return phase;
		},
		events: bus.events,
		stop,
		[Symbol.asyncDispose]: () => stop('Supervision tree disposed.'),
	});
}

export type { Context } from '@okikio/context';
export type { Observable } from '@okikio/observables/observable';
