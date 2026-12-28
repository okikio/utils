import { AsyncDisposableStack, asyncDispose, DisposableStack } from '@okikio/dispose';
import { type Temporal, temporal } from '@okikio/duration/temporal';
import type { ChildOptions, Clock, Context, CreateOptions, Owned } from './types.ts';
import { SystemClock } from './clock.ts';
import { combineSignals, linkSignal } from './signal.ts';
import { elapsedTarget } from './time.ts';

/** Identity, clock and cleanup authority always remain with the source lifetime. */
const lifetimeKeys = new Set<PropertyKey>([
	'id',
	'traceId',
	'deploymentId',
	'idempotencyKey',
	'startedAt',
	'deadline',
	'signal',
	'clock',
	'closed',
	'use',
	'adopt',
	'defer',
	'instrument',
	asyncDispose,
]);

/** Cancellation and cleanup authority is attached only to owners, never copied into a borrowed view. */
const owners = new WeakMap<Owned, Readonly<{ controller: AbortController; dispose: () => Promise<void> }>>();
/** Resolve nested capability views back to their source lifetime without retaining either object globally. */
const views = new WeakMap<object, Context>();

/** Error raised when a context has been cancelled. */
export class ContextCancelledError extends Error {
	/** Caller or runtime reason retained for cancellation or failure diagnostics. */
	readonly reason: unknown;

	/** Retain the caller's exact reason; a provider error can be inspected through cause and reason. */
	constructor(reason: unknown = undefined) {
		super('Context was cancelled.', reason === undefined ? undefined : { cause: reason });
		this.name = 'ContextCancelledError';
		this.reason = reason;
	}
}

/** Error raised when a context deadline has elapsed. */
export class ContextDeadlineExceededError extends Error {
	/** Latest permitted completion instant; serialized contexts use ISO timestamp text. */
	readonly deadline: Temporal.Instant;
	/** Instant when this observation was recorded. */
	readonly observedAt: Temporal.Instant;

	/** Record both the promised deadline and when the owning clock observed expiry. */
	constructor(deadline: Temporal.Instant, observedAt: Temporal.Instant) {
		super(`Context deadline ${deadline.toString()} was exceeded at ${observedAt.toString()}.`);
		this.name = 'ContextDeadlineExceededError';
		this.deadline = deadline;
		this.observedAt = observedAt;
	}
}

/** Return whether a reason represents explicit context cancellation or deadline expiry. */
export function cancelled(value: unknown): boolean {
	return value instanceof ContextCancelledError || value instanceof ContextDeadlineExceededError;
}

/**
 * Create an operation owner with its own cancellation and cleanup stack.
 *
 * A supplied signal is borrowed and linked until disposal. Clock and instrument
 * are also borrowed. The owner disposes only values explicitly registered with
 * use/adopt/defer; aborting its signal alone does not run that cleanup stack.
 * Every disposal call joins the same completion, including calls from an abort
 * observer or a cleanup callback. The closed observation settles after cleanup
 * and deadline retirement even when disposal rejects with a cleanup failure.
 * Cleanup callbacks must not await this same disposal completion: the completion
 * is waiting for those callbacks, so doing so creates a dependency cycle.
 */
export function create(options: CreateOptions): Owned {
	assertIdentifier(options.id, 'id');
	if (options.traceId !== undefined) assertIdentifier(options.traceId, 'traceId');
	if (options.deploymentId !== undefined) assertIdentifier(options.deploymentId, 'deploymentId');
	if (options.idempotencyKey !== undefined) assertIdentifier(options.idempotencyKey, 'idempotencyKey');

	const clock = options.clock ?? SystemClock;
	const startedAt = options.startedAt ?? clock.now();
	const controller = new AbortController();
	const resources = new AsyncDisposableStack();
	const unlinkParent = linkSignal(options.signal, controller);
	let resolveClosed!: () => void;
	const closed = new Promise<void>((resolve) => resolveClosed = resolve);
	/** Published before any callback can reenter; all callers join the entire cleanup lifetime. */
	let disposal: Promise<void> | undefined;
	let deadlineWait: Promise<void> | undefined;

	if (options.deadline !== undefined) {
		deadlineWait = waitForDeadline(options.deadline, clock, controller);
	}

	/**
	 * Cancel once, then join resources, the deadline wait, and the final closed notification.
	 * Publish the shared promise before cleanup can call back into disposal.
	 */
	const dispose = (): Promise<void> => {
		if (disposal !== undefined) return disposal;
		const completion = Promise.withResolvers<void>();
		disposal = completion.promise;

		// Closed is the last observation, after resources and the canceled clock
		// have retired. A cleanup failure must not skip either remaining action.
		const closing = new AsyncDisposableStack();
		closing.defer(resolveClosed);
		closing.defer(async () => {
			await deadlineWait;
		});
		closing.use(resources);

		// Unlink and abort synchronously so callers see cancellation immediately.
		// Structural signal implementations may throw while unlinking; cancellation
		// and owned cleanup still run, with all failures retained by the stacks.
		const cancellation = new DisposableStack();
		cancellation.defer(() => {
			if (!controller.signal.aborted) controller.abort(new ContextCancelledError('Context was disposed.'));
		});
		cancellation.defer(unlinkParent);
		try {
			cancellation.dispose();
		} catch (error) {
			closing.defer(() => {
				throw error;
			});
		}
		void closing.disposeAsync().then(completion.resolve, completion.reject);
		return disposal;
	};

	const owned = Object.freeze(
		{
			id: options.id,
			...(options.traceId !== undefined ? { traceId: options.traceId } : {}),
			...(options.deploymentId !== undefined ? { deploymentId: options.deploymentId } : {}),
			...(options.idempotencyKey !== undefined ? { idempotencyKey: options.idempotencyKey } : {}),
			startedAt,
			...(options.deadline !== undefined ? { deadline: options.deadline } : {}),
			signal: controller.signal,
			clock,
			...(options.instrument === undefined ? {} : { instrument: options.instrument }),
			closed,
			use<Value extends Disposable | AsyncDisposable | null | undefined>(value: Value): Value {
				return resources.use(value);
			},
			adopt<Value>(value: Value, disposer: (value: Value) => void | PromiseLike<void>): Value {
				return resources.adopt(value, disposer);
			},
			defer(disposer: () => void | PromiseLike<void>): void {
				resources.defer(disposer);
			},
			[asyncDispose]() {
				return dispose();
			},
		} satisfies Owned,
	);
	owners.set(owned, Object.freeze({ controller, dispose }));
	return owned;
}

/**
 * Derive a separately owned child that inherits identity, cancellation, and the
 * earlier of the two deadlines. Parent cancellation reaches the child signal;
 * it does not join the child cleanup. Dispose each returned child at its owner.
 */
export function child(parent: Context, options: ChildOptions = {}): Owned {
	const resolvedDeadline = earlier(parent.deadline, options.deadline);
	const id = options.id ?? parent.id;
	const traceId = options.traceId ?? parent.traceId;
	const deploymentId = options.deploymentId ?? parent.deploymentId;
	const idempotencyKey = options.idempotencyKey ?? parent.idempotencyKey;
	const startedAt = parent.startedAt;
	const signal = options.signal === undefined ? parent.signal : combineSignals([parent.signal, options.signal]);
	const clock = options.clock ?? parent.clock;
	const instrument = options.instrument ?? parent.instrument;
	return create({
		id,
		...(traceId ? { traceId } : {}),
		...(deploymentId ? { deploymentId } : {}),
		...(idempotencyKey ? { idempotencyKey } : {}),
		startedAt,
		...(resolvedDeadline ? { deadline: resolvedDeadline } : {}),
		signal,
		clock,
		...(instrument === undefined ? {} : { instrument }),
	});
}

/** Derive a child with an absolute deadline that cannot exceed its parent's deadline. */
export function deadline(parent: Context, value: Temporal.Instant): Owned {
	return child(parent, { deadline: value });
}

/**
 * Start a deadline wait and return the owner of a child operation.
 *
 * Like a timer, the wait becomes due after the supplied duration. Its action is
 * to abort the child's signal; this function does not run a callback or await
 * work. Pass the signal to cooperative I/O and check it between synchronous
 * steps. The inherited clock controls the wait, and an earlier parent deadline
 * still wins. Days mean 24 elapsed hours and weeks mean seven days; months and
 * years require a caller-chosen calendar and therefore reject here.
 *
 * The returned `Owned` context needs `await using` or explicit awaited disposal.
 * Disposal cancels the deadline wait, removes the parent listener, and releases
 * child-owned resources. Deadline expiry alone does not dispose those resources,
 * and disposing this child does not cancel its parent.
 *
 * @returns A child context immediately, not a Promise for the operation's value.
 */
export function timeout(parent: Context, duration: Temporal.DurationLike | string): Owned {
	const value = elapsedTarget(parent.clock.now(), duration);
	return deadline(parent, value);
}

// Keep the original operation across nested views. Ordinary methods still need
// the source receiver for private fields and must never be rebound this way.
const operations = new WeakMap<object, (view: never, ...args: never[]) => unknown>();

/**
 * Expose a function that takes a context as a bound method of a view.
 * Each derived view passes itself, including its local overrides. Read the method
 * from the view before calling it. A detached method retains that exact view.
 * For example, expose progress.report with `{ report: context.method(progress.report) }`
 * to let several steps call `ctx.report({ done, total })` on the same request.
 */
export function method<View extends Context, Args extends unknown[], Result>(
	operation: (view: View, ...args: Args) => Result,
): (...args: Args) => Result {
	const unbound = (): never => {
		throw new TypeError('Read the method from a context view before calling it.');
	};
	operations.set(unbound, (view, ...args) => Reflect.apply(operation, undefined, [view, ...args]));
	return unbound;
}

/**
 * Add local fields to the same operation. Also available as context.extend.
 *
 * The view retains the source context's cancellation and ownership identity. It is
 * useful when a focused utility adds one execution capability, such as permissions
 * or declared effects, while another utility adds a different typed view to the
 * same operation. Views can be nested safely.
 *
 * Context identity and lifetime operations cannot be replaced. Additional
 * capability fields use explicit shallow overrides, so a permission view can
 * narrow an earlier permission set without mutating its source. The result type
 * removes overridden fields before applying the replacement types. Use child()
 * when work needs a new independently owned cancellation and cleanup lifetime.
 */
export function view<Base extends Context, Extension extends object>(
	base: Base,
	extension: Extension & { readonly [Key in Extract<keyof Extension, keyof Owned>]: never },
): Omit<Base, keyof Extension> & Readonly<Extension> {
	for (
		let owner: object | null = extension;
		owner !== null && owner !== Object.prototype;
		owner = Object.getPrototypeOf(owner)
	) {
		for (const key of Reflect.ownKeys(owner)) {
			if (lifetimeKeys.has(key)) throw new TypeError(`Context view cannot replace lifetime property ${String(key)}.`);
		}
	}
	const value = Object.create(Object.getPrototypeOf(base)) as Omit<Base, keyof Extension> & Readonly<Extension>;
	delegateProperties(value, extension);
	delegateProperties(value, base);
	Object.freeze(value);
	views.set(value, base);
	return value;
}

/**
 * Add or replace local fields without changing the original context.
 * The returned object is shallowly frozen. It shares the owner's signal, clock
 * and cleanup stack. Dispose the original owner once. Use child for a new lifetime.
 *
 * TypeScript keeps omitted fields and uses the new types for overridden fields.
 * Keep replacements compatible with any inherited operations that read them.
 * This is the same function as view, including its lifetime property checks.
 *
 * @example
 * ```ts
 * const account = context.extend(request, { accountId: 42, locale: 'en' });
 * const email = context.extend(account, { locale: 'fr' as const });
 * // email.accountId is a number. account.locale is still 'en'.
 * ```
 */
export const extend: typeof view = view;

/**
 * Delegate data, getters and methods without flattening a class or changing its receiver.
 *
 * A view borrows the original object. Forwarding getters preserves non-enumerable
 * and inherited fields; binding method reads preserves private-field receivers.
 * The cache keeps repeated reads of the same method stable without modifying it.
 */
function delegateProperties(target: object, source: object): void {
	const methods = new WeakMap<(...args: never[]) => unknown, (...args: never[]) => unknown>();
	for (
		let owner: object | null = source;
		owner !== null && owner !== Object.prototype;
		owner = Object.getPrototypeOf(owner)
	) {
		for (const key of Reflect.ownKeys(owner)) {
			if (Object.hasOwn(target, key)) continue;
			const descriptor = Object.getOwnPropertyDescriptor(owner, key)!;
			const read = (): unknown => {
				const value: unknown = Reflect.get(source, key, source);
				if (typeof value !== 'function' || key === 'constructor') return value;
				const callable = value as (...args: never[]) => unknown;
				let method = methods.get(callable);
				if (method === undefined) {
					const operation = operations.get(callable);
					if (operation) {
						method = (...args: never[]) => Reflect.apply(operation, undefined, [target, ...args]);
						operations.set(method, operation);
					} else {
						method = callable.bind(source);
					}
					methods.set(callable, method);
				}
				return method;
			};
			Object.defineProperty(target, key, {
				enumerable: descriptor.enumerable,
				configurable: false,
				// Data descriptors retain their public shape and exact capability identity.
				// Getters still delegate to the original receiver instead of being flattened.
				...('value' in descriptor ? { value: read(), writable: false } : { get: read }),
			});
		}
	}
}

/** Cancel an owned context or a view of that owned context. Repeated cancellation is harmless. */
export function cancel(value: Owned, reason: unknown = new ContextCancelledError()): void {
	const owner = findOwner(value);
	if (owner === undefined) throw new TypeError('Context is not owned by @okikio/context.');
	if (!owner.controller.signal.aborted) owner.controller.abort(reason);
}

/**
 * Check the current clock before cancellation, so an elapsed deadline wins even
 * before its timer continuation runs. Non-context abort reasons are wrapped in
 * ContextCancelledError; cause() retains the original signal reason.
 */
export function check(value: Pick<Context, 'clock' | 'deadline' | 'signal'>): void {
	if (value.deadline !== undefined) {
		const observedAt = value.clock.now();
		if (temporal.Instant.compare(observedAt, value.deadline) >= 0) {
			throw new ContextDeadlineExceededError(value.deadline, observedAt);
		}
	}
	if (!value.signal.aborted) return;
	const reason = value.signal.reason;
	if (reason instanceof ContextDeadlineExceededError || reason instanceof ContextCancelledError) throw reason;
	throw new ContextCancelledError(reason);
}

/** Return the cancellation reason without changing control flow. */
export function cause(value: Pick<Context, 'signal'>): unknown {
	return value.signal.aborted ? value.signal.reason : undefined;
}

/** Return the exact non-negative time remaining, without timer rounding or timer-length limits. */
export function remaining(value: Pick<Context, 'clock' | 'deadline'>): Temporal.Duration | undefined {
	if (value.deadline === undefined) return undefined;
	const now = value.clock.now();
	return temporal.Instant.compare(value.deadline, now) <= 0
		? temporal.Duration.from({ seconds: 0 })
		: now.until(value.deadline);
}

/** Resolve the owner behind zero or more runtime-local context views. */
function findOwner(
	value: Context,
): Readonly<{ controller: AbortController; dispose: () => Promise<void> }> | undefined {
	let current: Context | undefined = value;
	const seen = new Set<Context>();
	while (current !== undefined && !seen.has(current)) {
		seen.add(current);
		const owner = owners.get(current as Owned);
		if (owner !== undefined) return owner;
		current = views.get(current);
	}
	return undefined;
}

/**
 * Selects the earlier of two optional deadlines so child contexts can only shorten, never extend, parent lifetime.
 *
 * @internal
 */
function earlier(
	left: Temporal.Instant | undefined,
	right: Temporal.Instant | undefined,
): Temporal.Instant | undefined {
	if (left === undefined) return right;
	if (right === undefined) return left;
	return temporal.Instant.compare(right, left) < 0 ? right : left;
}

/**
 * Keep the absolute deadline authoritative across bounded clock waits.
 * A long deadline can require several timer slices. Recheck after each slice
 * rather than treating the timer limit as the deadline. Abort stops scheduling;
 * disposal joins this waiter before reporting the owner closed.
 * @internal
 */
async function waitForDeadline(deadline: Temporal.Instant, clock: Clock, controller: AbortController): Promise<void> {
	try {
		while (!controller.signal.aborted) {
			const now = clock.now();
			const milliseconds = millisecondsUntil(deadline, now);
			if (milliseconds === 0) {
				controller.abort(new ContextDeadlineExceededError(deadline, now));
				return;
			}
			await clock.sleep(milliseconds, controller.signal);
		}
	} catch (error) {
		// Cancellation settles the wait; an independent clock failure must not
		// silently leave deadline-bound work active without a functioning timer.
		if (!controller.signal.aborted) controller.abort(error);
	}
}

/** Round future nanoseconds up to a bounded timer delay so a fractional millisecond cannot expire early. @internal */
function millisecondsUntil(deadline: Temporal.Instant, now: Temporal.Instant): number {
	const difference = deadline.epochNanoseconds - now.epochNanoseconds;
	if (difference <= 0n) return 0;
	const milliseconds = (difference + 999_999n) / 1_000_000n;
	return Number(milliseconds > 2_147_483_647n ? 2_147_483_647n : milliseconds);
}

/**
 * Keep operation identities non-empty and bounded before storing them in local or transport context data.
 *
 * @internal
 */
function assertIdentifier(value: string, name: string): void {
	if (value.trim().length === 0) throw new TypeError(`${name} must not be empty.`);
	if (value.length > 512) throw new TypeError(`${name} must not exceed 512 characters.`);
}
export { millisecondsUntil };
