/**
 * Synchronous typed state for local progress displays and coordination.
 *
 * A cell owns updates and subscriptions. Its reader exposes only reading and
 * observation, so attaching the reader to a Context does not grant mutation or
 * disposal authority. Values are borrowed; publish immutable values or replace
 * them with update(). This module does not recursively proxy or freeze payloads.
 * @module
 */
import { DisposableStack, dispose } from '@okikio/dispose';
import { EventBus } from '@okikio/observables/events';
import { Observable } from '@okikio/observables/observable';

/** One committed state transition; revisions increase even inside a notification batch. */
export interface Change<Value> {
	/** Value before the first update represented by this notification. */
	readonly previous: Value;
	/** Latest committed value represented by this notification. */
	readonly value: Value;
	/** Monotonic revision of the latest committed value. */
	readonly revision: number;
}

/** Disposable observation with no state-update or cell-disposal authority. */
export interface Subscription extends Disposable {
	/** True after explicit disposal, cancellation or cell closure. */
	readonly closed: boolean;
	/** Remove this subscriber exactly once, attempting every release even when signal unlinking throws. */
	unsubscribe(): void;
}

/** Optional ownership and initial-notification policy for one subscriber. */
export interface SubscribeOptions {
	/** Aborting this signal removes only this subscriber. */
	readonly signal?: AbortSignal;
	/** Deliver the current value immediately; defaults to false. */
	readonly immediate?: boolean;
}

/** Read capability that can be safely borrowed by a Context or a UI component. */
export interface Reader<Value> {
	/** Latest revision, beginning at zero. */
	readonly revision: number;
	/** Return the current value without copying or acquiring ownership. */
	get(): Value;
	/** Future changes as an owned-library Observable; completes when the cell closes and never exposes emission authority. */
	readonly changes: Observable<Change<Value>>;
	/** Observe future committed changes; callback errors are isolated from updates. */
	subscribe(observer: (change: Change<Value>) => void, options?: SubscribeOptions): Subscription;
}

/** State owner; keep this capability with the code responsible for mutations. */
export interface Cell<Value> extends Disposable {
	/** Separate runtime facade containing only read and subscribe operations. */
	readonly reader: Reader<Value>;
	/** Whether this cell has closed and stopped accepting updates. */
	readonly closed: boolean;
	/** Most recent observer/reporting error, retained without an unbounded error log. */
	readonly observerError: unknown;
	/** Replace the current value; equal values do not advance the revision. */
	set(value: Value): void;
	/** Derive a replacement from the current value. */
	update(change: (value: Value) => Value): void;
	/** Coalesce synchronous nested updates into one notification; this is not rollback. */
	batch<Return>(action: () => Return): Return;
}

/** Equality, notification bounds and diagnostics chosen by the state owner. */
export interface Options<Value> {
	/** Equality used to skip unchanged values; defaults to Object.is. */
	readonly equal?: (left: Value, right: Value) => boolean;
	/** Maximum synchronous feedback passes per update; defaults to 32. */
	readonly notificationLimit?: number;
	/** Optional isolated report. Returned Promise rejections are retained without calling this handler again. */
	readonly onError?: (error: unknown) => void | PromiseLike<void>;
}

/** Keep reporting failures separate from committed state, even for a rejecting async reporter. */
export function reportFailure(
	options: Pick<Options<unknown>, 'onError'>,
	error: unknown,
	remember: (reason: unknown) => void,
): void {
	remember(error);
	if (!options.onError) return;
	try {
		const pending = options.onError(error);
		if (pending !== undefined) Promise.resolve(pending).catch(remember);
	} catch (failure) {
		remember(failure);
	}
}

/** An observer can return a promise at runtime even though its public return type is void. */
function notify<Value>(
	observer: (change: Change<Value>) => void,
	change: Change<Value>,
	report: (failure: unknown) => void,
): void {
	try {
		const result: unknown = observer(change);
		if (result !== null && typeof result === 'object' && 'then' in result) Promise.resolve(result).catch(report);
	} catch (error) {
		report(error);
	}
}

/** A structural signal can close the cell before add returns or retain the listener and throw.
 * The two guards preserve both errors when unlinking also fails.
 */
function attach(signal: AbortSignal, subscription: Subscription): void {
	const stop = subscription.unsubscribe;
	using rollback = new DisposableStack();
	let attached = false;
	rollback.defer(() => {
		if (!attached) stop();
	});
	using registration = new DisposableStack();
	registration.defer(() => {
		if (!attached || subscription.closed) signal.removeEventListener('abort', stop);
	});
	signal.addEventListener('abort', stop, { once: true });
	if (signal.aborted) stop();
	attached = true;
}

/**
 * Only a borrowed signal needs an adapter. A host can throw while removing its
 * listener. EventBus must finish all other observers before we report that error.
 * The Observable signal option unlinks before source cleanup, so it cannot give
 * this guarantee when a structural AbortSignal throws.
 */
function listen<Value>(
	bus: EventBus<Change<Value>>,
	signal: AbortSignal,
	next: (change: Change<Value>) => void,
	releases: () => DisposableStack | undefined,
): Subscription {
	// A borrowed getter can throw. Check before attaching anything to the bus.
	const aborted = signal.aborted;
	let linked = false;
	const source = bus.subscribe({
		next,
		complete() {
			if (!linked) return;
			const stack = releases();
			if (stack) stack.use(subscription);
			else unsubscribe();
		},
	});
	function unsubscribe(): void {
		source.unsubscribe();
		if (!linked) return;
		linked = false;
		signal.removeEventListener('abort', unsubscribe);
	}
	const subscription: Subscription = Object.freeze({
		get closed() {
			return source.closed;
		},
		unsubscribe,
		[dispose]: unsubscribe,
	});
	if (aborted) source.unsubscribe();
	if (!source.closed) {
		attach(signal, subscription);
		linked = !source.closed;
	}
	return subscription;
}

/** A read-only stream must hide EventBus.emit and close. Subscribe only to later revisions. */
function changesOf<Value>(bus: EventBus<Change<Value>>, reader: Reader<Value>): Observable<Change<Value>> {
	return new Observable<Change<Value>>((observer) => {
		const after = reader.revision;
		return bus.subscribe({
			next(change) {
				if (change.revision > after) observer.next(change);
			},
			complete: () => observer.complete(),
			error: (error) => observer.error(error),
		});
	});
}

/**
 * Create one state cell without installing listeners or timers elsewhere.
 *
 * The reader exposes get and observation without exposing set or disposal.
 * A revision lets observers skip changes committed before they joined, including
 * subscriptions added while EventBus is delivering a batch. Each accepted write
 * advances it once. Exhaustion throws before committing an imprecise number.
 *
 * During batching and reentrant notifications, only one pending change is
 * retained. Nested updates preserve the first previous value and latest value.
 * A feedback loop is stopped after notificationLimit passes; the latest state
 * remains readable and observerError records the problem. Observers do not
 * decide whether the state update succeeded.
 *
 * Disposal stops admission first, then attempts every subscription release and
 * Observable completion. Borrowed-signal cleanup failures are thrown after the
 * other releases have been attempted. Failed subscription acquisition rolls
 * back any listener already retained by the supplied signal.
 *
 * @example
 * ```ts
 * import * as state from '@okikio/context/state';
 * using progress = state.create({ completed: 0, total: 10 });
 * using subscription = progress.reader.subscribe(({ value }) => console.log(value.completed));
 * progress.update((value) => ({ ...value, completed: value.completed + 1 }));
 * ```
 */
export function create<Value>(initial: Value, options: Options<Value> = {}): Cell<Value> {
	const limit = options.notificationLimit ?? 32;
	if (!Number.isSafeInteger(limit) || limit < 1) {
		throw new RangeError('State notification limit must be a positive integer.');
	}
	const equal = options.equal ?? Object.is;
	// Reading and replacing a value needs no stream. A first subscriber after
	// disposal must still receive completion instead of a fresh, open channel.
	let bus: EventBus<Change<Value>> | undefined;
	function events(): EventBus<Change<Value>> {
		if (!bus) {
			bus = new EventBus<Change<Value>>();
			if (closed) bus.close();
		}
		return bus;
	}
	// EventBus owns the only subscriber registry. Signal removal can throw, so
	// collect those releases during close and run them after every observer completes.
	let closing: DisposableStack | undefined;
	let changes: Observable<Change<Value>> | undefined;
	let current = initial;
	let revision = 0;
	let closed = false;
	let depth = 0;
	let notifying = false;
	let pending: Change<Value> | undefined;
	let observerError: unknown;

	function remember(error: unknown): void {
		observerError = error;
	}
	function report(error: unknown): void {
		reportFailure(options, error, remember);
	}

	/** Deliver bounded synchronous feedback with at most one pending aggregate. */
	function flush(): void {
		if (closed || notifying || depth > 0) return;
		notifying = true;
		let passes = 0;
		try {
			while (pending !== undefined && !closed) {
				if (passes++ >= limit) {
					pending = undefined;
					report(new RangeError('State observer feedback exceeded the notification limit.'));
					break;
				}
				const change = pending;
				pending = undefined;
				bus?.emit(change);
			}
		} finally {
			notifying = false;
		}
	}

	/** Reject writes after disposal before evaluating caller-owned update functions. */
	function assertOpen(): void {
		if (closed) throw new ReferenceError('State cell is closed.');
	}

	/** Commit before announcing, so every observer can read the accepted latest value. */
	function set(value: Value): void {
		assertOpen();
		if (equal(current, value)) return;
		if (!Number.isSafeInteger(revision + 1)) throw new RangeError('State revision exceeded safe integer precision.');
		const previous = pending === undefined ? current : pending.previous;
		current = value;
		revision++;
		// A future subscriber starts at this revision. Preserve a batch's first
		// previous value in case the first listener joins before the batch ends.
		if (!bus && depth === 0) return;
		pending = Object.freeze({ previous, value, revision });
		flush();
	}

	const reader: Reader<Value> = Object.freeze({
		get revision() {
			return revision;
		},
		get: () => current,
		get changes() {
			return changes ??= changesOf(events(), reader);
		},
		subscribe(
			observer: (change: Change<Value>) => void,
			{ signal, immediate = false }: SubscribeOptions = {},
		): Subscription {
			const after = revision;
			function next(change: Change<Value>): void {
				// EventBus iterates a live set. A subscriber added by another subscriber
				// has already seen the current revision through get() or immediate.
				if (change.revision > after) notify(observer, change, report);
			}
			const subscription = signal ? listen(events(), signal, next, () => closing) : events().subscribe(next);
			if (immediate && !subscription.closed) {
				notify(observer, Object.freeze({ previous: current, value: current, revision }), report);
			}
			return subscription;
		},
	});
	return Object.freeze({
		reader,
		get closed() {
			return closed;
		},
		get observerError() {
			return observerError;
		},
		set,
		update(change: (value: Value) => Value): void {
			assertOpen();
			set(change(current));
		},
		/** Flush on unwind even when action throws; already committed updates are not rolled back. */
		batch<Return>(action: () => Return): Return {
			assertOpen();
			depth++;
			try {
				return action();
			} finally {
				depth--;
				flush();
			}
		},
		[dispose](): void {
			if (closed) return;
			closed = true;
			pending = undefined;
			if (!bus) return;
			using cleanup = new DisposableStack();
			closing = cleanup;
			try {
				bus.close();
			} finally {
				closing = undefined;
			}
		},
	});
}
