/**
 * Observe a borrowed event target with optional cancellation.
 *
 * Each subscription owns one listener. The target remains borrowed, so closing
 * the observation never closes a socket, Worker, or other event producer.
 * Use the existing @okikio/observables operators to transform events. Pass
 * a request signal to end observation when the request closes.
 * @module
 */
import { Observable, type SubscriptionObserver } from '@okikio/observables/observable';

/** Small event target contract for native targets and typed test adapters. */
export interface Source<Value> {
	/** Register this exact listener without transferring ownership of the producer. */
	addEventListener(type: string, listener: (value: Value) => void, options?: boolean | Options): void;
	/** Remove the same listener using its original capture mode. */
	removeEventListener(type: string, listener: (value: Value) => void, options?: boolean | Options): void;
}

/** Listener options are captured once. Passing a signal is optional. */
export interface Options {
	/** Complete this subscription when the signal aborts. Omit for manual unsubscribe. */
	readonly signal?: AbortSignal;
	/** Use the target's capture phase; defaults to false. */
	readonly capture?: boolean;
	/** Promise not to cancel the native default action when true. */
	readonly passive?: boolean;
	/** Deliver at most one event per subscriber, then complete; enforced even by minimal mocks. */
	readonly once?: boolean;
}

/** Event payload carried by a structural target's ordinary listener. */
export type SourceValue<Target> = Target extends Source<infer Value> ? Value : never;

/**
 * Infer native payloads from the target's onkeydown/onmessage-style properties.
 *
 * The target supplies its own realm types. This avoids forcing the DOM library
 * into Node or Worker consumers, where Window declarations are incorrect or
 * conflict with WebWorker declarations. Targets without such properties retain
 * the payload declared by their structural listener contract. Native DOM error
 * listeners use ErrorEvent rather than the legacy onerror callback's string argument.
 */
export type EventValue<Target, Name extends string> = `on${Name}` extends keyof Target
	? NonNullable<Target[`on${Name}`]> extends (...args: infer Arguments) => unknown
		? Name extends 'error' ? Target extends (
				typeof globalThis[
					Extract<
						keyof typeof globalThis,
						'Window' | 'Document' | 'HTMLElement' | 'SVGElement' | 'MathMLElement'
					>
				] extends infer Constructor
					? Constructor extends { readonly prototype: infer NativeTarget } ? NativeTarget : never
					: never
			) ? typeof globalThis extends { readonly ErrorEvent: { readonly prototype: infer NativeEvent } } ? NativeEvent
				: Arguments[0]
			: Arguments[0]
		: Arguments[0]
	: SourceValue<Target>
	: SourceValue<Target>;
/**
 * Listen to a borrowed target. Each subscription owns a separate listener.
 * Use `events.from(target, 'change')` for manual unsubscribe, or pass
 * `{ signal: request.signal }` when the request should stop it as well.
 *
 * Nothing is attached until subscribe(). A context abort completes the
 * observation; explicit unsubscribe only detaches that subscription. An
 * already-aborted context completes without touching the target. Listener
 * options are snapshotted when this function is called.
 *
 * @example Observe a borrowed target within a screen lifetime
 * ```ts
 * import * as events from '@okikio/context/events';
 * const screen = new AbortController();
 * const target = new EventTarget();
 * const updates = events.from(target, 'update', { signal: screen.signal });
 * using subscription = updates.subscribe({ next: (event) => console.log(event.type) });
 * target.dispatchEvent(new Event('update'));
 * screen.abort();
 * ```
 */
export function from<Target extends Source<unknown>, Name extends string>(
	target: Target,
	type: Name,
	options?: Options,
): Observable<EventValue<Target, Name>>;
/** Existing context-first calls take their cancellation signal from the context. */
export function from<Target extends Source<unknown>, Name extends string>(
	ctx: { readonly signal: AbortSignal },
	target: Target,
	type: Name,
	options?: Omit<Options, 'signal'>,
): Observable<EventValue<Target, Name>>;
/** Normalize the two call forms before acquiring a listener. */
export function from<Value>(
	first: Source<Value> | { readonly signal: AbortSignal },
	second: string | Source<Value>,
	third?: Options | string,
	last?: Options,
): Observable<Value> {
	// The event name distinguishes both call forms even if a target also exposes a signal.
	if (typeof second === 'string') return observe(first as Source<Value>, second, third as Options | undefined);
	return observe(second, third as string, { ...last, signal: (first as { signal: AbortSignal }).signal });
}

/** Snapshot options at construction. Dispatch belongs to the target, so no shared bus or listener is needed. */
function observe<Value>(target: Source<Value>, type: string, options: Options = {}): Observable<Value> {
	const { capture = false, passive, once = false, signal } = options;
	const settings = { capture, passive, once, signal };
	return new Observable<Value>((observer) => subscribe(target, type, observer, settings));
}

/** One registration owns the callbacks that remove this exact listener. */
function subscribe<Value>(
	target: Source<Value>,
	type: string,
	observer: SubscriptionObserver<Value>,
	{ capture = false, passive, once, signal }: Options,
): (() => void) | undefined {
	// Give each structural target its own copy. It may modify the options.
	const listener = passive === undefined ? capture : { capture, passive };
	if (signal?.aborted) {
		observer.complete();
		return;
	}
	// A once listener stops before calling user code. Otherwise dispatch inside
	// the callback would deliver a second value before unsubscribe can run.
	let stopped = false;
	let linked = signal !== undefined;
	let attached = false;
	let registering = true;

	/** Both removals must run, even if a borrowed signal throws while unlinking. */
	function stop(): void {
		stopped = true;
		try {
			if (linked) {
				linked = false;
				signal?.removeEventListener('abort', abort);
			}
		} finally {
			if (attached && !registering) {
				attached = false;
				target.removeEventListener(type, receive, capture);
			}
		}
	}

	/** A structural target can emit or abort before addEventListener returns.
	 * Wait for registration to finish so completion always follows removal. */
	function complete(): void {
		stopped = true;
		if (registering) return;
		try {
			stop();
		} catch (error) {
			observer.error(error);
			return;
		}
		observer.complete();
	}

	function abort(): void {
		if (!stopped) complete();
	}

	function receive(value: Value): void {
		if (stopped || observer.closed) return;
		if (once) {
			try {
				stop();
			} catch (error) {
				observer.error(error);
				return;
			}
		}
		observer.next(value);
		if (once) complete();
	}

	try {
		signal?.addEventListener('abort', abort, { once: true });
		if (signal?.aborted) stopped = true;
		if (!stopped) {
			// Register removal before calling out. A host can attach and then throw.
			// A synchronous once event marks itself stopped before notifying user code.
			attached = true;
			target.addEventListener(type, receive, listener);
		}
	} catch (error) {
		registering = false;
		try {
			stop();
		} catch (cleanupError) {
			throw new AggregateError([error, cleanupError], 'Event listener setup and cleanup failed.');
		}
		throw error;
	}
	registering = false;
	if (stopped) complete();
	else if (observer.closed) stop();
	return stop;
}
