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
	/** Read-only view, created on first access and shared by all readers of this cell. */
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
	state: State<Value>,
): void {
	try {
		const result: unknown = observer(change);
		if (result !== null && typeof result === 'object' && 'then' in result) {
			Promise.resolve(result).catch((error) => state.report(error));
		}
	} catch (error) {
		state.report(error);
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
	state: State<Value>,
): Subscription {
	// A borrowed getter can throw. Check before attaching anything to the bus.
	const aborted = signal.aborted;
	// Clear the signal even if removal throws. Callers can keep the closed
	// subscription to inspect its status without retaining the whole request.
	let linked: AbortSignal | undefined;
	const source = bus.subscribe({
		next,
		complete() {
			if (!linked) return;
			state.release(subscription);
		},
	});
	function unsubscribe(): void {
		source.unsubscribe();
		if (!linked) return;
		const owner = linked;
		linked = undefined;
		owner.removeEventListener('abort', unsubscribe);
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
		if (!source.closed) linked = signal;
	}
	return subscription;
}

/** A read-only stream must hide EventBus.emit and close. Subscribe only to later revisions. */
function changesOf<Value>(
	bus: EventBus<Change<Value>>,
	reader: Pick<Reader<Value>, 'revision'>,
): Observable<Change<Value>> {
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
 * Read cell.reader to borrow the same read-only view each time. Writing alone creates
 * neither the reader nor a stream. The first subscription or access to changes creates the event bus.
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
export function create<Value>(initial: Value, options?: Options<Value>): Cell<Value> {
	// Give the owner a writer immediately. A progress display only gets the
	// reader, allocated on first access. The mutable record never leaves here.
	return new Writer(new State(initial, options));
}

/** Public callbacks keep their receiver when passed to a timer, queue or disposal stack.
 * Use arrow fields only where callers can detach the operation. All instances
 * share the getters and the code that validates, batches and publishes writes. */
class Writer<Value> implements Cell<Value> {
	readonly #state: State<Value>;
	#reader?: Reader<Value>;

	constructor(state: State<Value>) {
		this.#state = state;
		// Preserve own enumerable fields for object spread. Install the getter
		// itself so creating the writer does not eagerly read or allocate a reader.
		Object.defineProperty(this, 'reader', reader);
		Object.defineProperty(this, 'closed', closed);
		Object.defineProperty(this, 'observerError', observerError);
		Object.freeze(this);
	}

	get reader(): Reader<Value> {
		return this.#reader ??= new CellReader(this.#state);
	}

	get closed(): boolean {
		return this.#state.closed;
	}

	get observerError(): unknown {
		return this.#state.observerError;
	}

	readonly set = (value: Value): void => this.#state.set(value);
	readonly update = (change: (value: Value) => Value): void => {
		this.#state.assertOpen();
		this.#state.set(change(this.#state.current));
	};
	readonly batch = <Return>(action: () => Return): Return => this.#state.batch(action);
	readonly [dispose] = (): void => this.#state.close();
}

/** Mapped readers pass subscribe on as a standalone callback. Keep the value
 * accessible after close without retaining the writer or exposing its methods. */
class CellReader<Value> implements Reader<Value> {
	readonly #state: State<Value>;
	#changes?: Observable<Change<Value>>;

	constructor(state: State<Value>) {
		this.#state = state;
		Object.defineProperty(this, 'revision', revision);
		Object.defineProperty(this, 'changes', changes);
		Object.freeze(this);
	}

	get revision(): number {
		return this.#state.revision;
	}

	get changes(): Observable<Change<Value>> {
		return this.#changes ??= changesOf(this.#state.events(), this);
	}

	readonly get = (): Value => this.#state.current;
	readonly subscribe = (
		observer: (change: Change<Value>) => void,
		{ signal, immediate = false }: SubscribeOptions = {},
	): Subscription => {
		const state = this.#state;
		const after = state.revision;
		function next(change: Change<Value>): void {
			// EventBus iterates a live set. Ignore the in-flight change if we joined mid-delivery.
			if (change.revision > after) notify(observer, change, state);
		}
		const bus = state.events();
		const subscription = signal ? listen(bus, signal, next, state) : bus.subscribe(next);
		if (immediate && !subscription.closed) {
			const value = state.current;
			notify(observer, Object.freeze({ previous: value, value, revision: state.revision }), state);
		}
		return subscription;
	};
}

/** One current value and at most one pending notification. EventBus owns the subscribers. */
class State<Value> {
	current: Value;
	revision = 0;
	closed = false;
	observerError: unknown;
	#releases: DisposableStack | undefined;
	#options: Pick<Options<Value>, 'onError'> | undefined;
	#equal: (left: Value, right: Value) => boolean;
	readonly #limit: number;
	#bus?: EventBus<Change<Value>>;
	#pending: Change<Value> | undefined;
	#depth = 0;
	#notifying = false;

	constructor(initial: Value, options?: Options<Value>) {
		this.#limit = options?.notificationLimit ?? 32;
		if (!Number.isSafeInteger(this.#limit) || this.#limit < 1) {
			throw new RangeError('State notification limit must be a positive integer.');
		}
		// Options can come from a stored owner. A borrowed reader must never keep
		// its database client, migrations or original initializer alive.
		this.#options = options?.onError ? { onError: options.onError } : undefined;
		this.#equal = options?.equal ?? Object.is;
		this.current = initial;
	}

	/** A first subscriber after close must see completion, even if no bus existed at close. */
	events(): EventBus<Change<Value>> {
		if (!this.#bus) {
			this.#bus = new EventBus<Change<Value>>();
			if (this.closed) this.#bus.close();
		}
		return this.#bus;
	}

	/** Only a failing observer needs a callback for a rejected diagnostic report. */
	report(error: unknown): void {
		if (!this.#options) {
			this.observerError = error;
			return;
		}
		reportFailure(this.#options, error, (reason) => {
			this.observerError = reason;
		});
	}

	assertOpen(): void {
		if (this.closed) throw new ReferenceError('State cell is closed.');
	}

	/** Commit before announcing so every observer can read the latest accepted value. */
	set(value: Value): void {
		this.assertOpen();
		// Call user code without giving it the private state as its receiver.
		const equal = this.#equal;
		if (equal(this.current, value)) return;
		if (!Number.isSafeInteger(this.revision + 1)) {
			throw new RangeError('State revision exceeded safe integer precision.');
		}
		const previous = this.#pending === undefined ? this.current : this.#pending.previous;
		this.current = value;
		this.revision++;
		// The first listener may join partway through a batch and need the original value.
		if (!this.#bus && this.#depth === 0) return;
		this.#pending = Object.freeze({ previous, value, revision: this.revision });
		this.#flush();
	}

	/** Flush on unwind even when action throws. Committed updates are never rolled back. */
	batch<Return>(action: () => Return): Return {
		this.assertOpen();
		this.#depth++;
		try {
			return action();
		} finally {
			this.#depth--;
			this.#flush();
		}
	}

	/** Reentrant writes replace the pending change. Only the outer call drains it. */
	#flush(): void {
		if (this.closed || this.#notifying || this.#depth > 0) return;
		this.#notifying = true;
		let passes = 0;
		try {
			while (this.#pending !== undefined && !this.closed) {
				if (passes++ >= this.#limit) {
					this.#pending = undefined;
					this.report(new RangeError('State observer feedback exceeded the notification limit.'));
					break;
				}
				const change = this.#pending;
				this.#pending = undefined;
				this.#bus?.emit(change);
			}
		} finally {
			this.#notifying = false;
		}
	}

	/** Only signal subscriptions need deferred cleanup. EventBus closes them
	 * synchronously, so collect the removals until all observers have finished. */
	release(subscription: Subscription): void {
		this.#releases ??= new DisposableStack();
		this.#releases.use(subscription);
	}

	/** Complete every observer before unlinking borrowed signals, which can throw. */
	close(): void {
		if (this.closed) return;
		this.closed = true;
		// The reader may outlive its writer. It still owns the final value and
		// error, but no future write needs application callbacks or their data.
		this.#equal = Object.is;
		this.#options = undefined;
		this.#pending = undefined;
		if (!this.#bus) return;
		try {
			this.#bus.close();
		} finally {
			const releases = this.#releases;
			this.#releases = undefined;
			releases?.dispose();
		}
	}
}

/** Read the prototype once at module load. No prototype is changed.
 * Object spread must still include the live fields of the original plain objects.
 * Install the same getters on every instance. Creating a getter closure per field
 * would retain a separate set of descriptors for each short-lived cell. */
function field<T extends object>(prototype: T, key: keyof T): PropertyDescriptor {
	// A descriptor must never inherit a setter or value from Object.prototype.
	const get = Object.getOwnPropertyDescriptor(prototype, key)?.get;
	if (!get) throw new TypeError('Missing state getter ' + String(key));
	const descriptor: PropertyDescriptor = Object.create(null);
	descriptor.get = get;
	descriptor.enumerable = true;
	return descriptor;
}

const reader = field(Writer.prototype, 'reader');
const closed = field(Writer.prototype, 'closed');
const observerError = field(Writer.prototype, 'observerError');
const revision = field(CellReader.prototype, 'revision');
const changes = field(CellReader.prototype, 'changes');
