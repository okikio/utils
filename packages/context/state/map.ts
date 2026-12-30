/** Read-only derived cells own their subscriptions; upstream mutation stays with the original owners. @module */
import { DisposableStack } from '@okikio/dispose';
import { create, reportFailure } from './cell.ts';
import type { Options, Reader } from './cell.ts';

/** A read-only result computed from other readers. Disposal stops updates and leaves the last value readable. */
export interface Mapped<Value> extends Reader<Value>, Disposable {
	/** Once closed, the reader no longer follows upstream changes. */
	readonly closed: boolean;
	/** Latest transform/equality/observer/reporting defect. A failed calculation keeps its last accepted value. */
	readonly error: unknown;
}
/** Infer each borrowed reader's current payload without granting write authority. */
export type ValuesType<Readers extends readonly Reader<unknown>[]> = {
	readonly [Key in keyof Readers]: Readers[Key] extends Reader<infer Value> ? Value : never;
};

/**
 * Compute a value now and update it whenever the input changes. Equal results
 * do not notify subscribers. If the first calculation fails, map throws before
 * subscribing. A later failure leaves the last good result readable.
 *
 * @example
 * ```ts
 * import * as state from '@okikio/context/state';
 * using pages = state.create(0);
 * using percent = state.map(pages.reader, (count) => count * 4);
 * pages.set(5);
 * console.log(percent.get()); // 20
 * ```
 */
export function map<Value, Next>(
	reader: Reader<Value>,
	transform: (value: Value) => Next,
	options: Options<Next> = {},
): Mapped<Next> {
	// A single input does not need a tuple allocation on every update.
	return derive([reader], () => transform(reader.get()), options);
}

/**
 * Combine borrowed readers without implying a transaction across their owners.
 * Read every source when any source announces a change. Independently owned
 * cells may therefore expose intermediate combinations; this is not a transaction.
 *
 * An initial calculation failure throws before listeners are acquired. Later defects
 * retain the last accepted value and remain available through error, including
 * after a later successful update. Payloads remain borrowed; publish immutable values.
 */
export function combine<const Readers extends readonly Reader<unknown>[], Next>(
	readers: Readers,
	project: (values: ValuesType<Readers>) => Next,
	options: Options<Next> = {},
): Mapped<Next> {
	const owned = Object.freeze([...readers]);
	return derive(owned, () => project(owned.map((reader) => reader.get()) as ValuesType<Readers>), options);
}

/** Subscribe only after the first calculation succeeds. Own the subscriptions, never the input cells. */
function derive<Next>(owned: readonly Reader<unknown>[], read: () => Next, options: Options<Next>): Mapped<Next> {
	const cell = create(read(), options);
	const resources = new DisposableStack();
	resources.use(cell);
	let error: unknown;
	let failed = false;
	// A closed reader still exposes its last value. Release the transform
	// as well as its subscriptions so that value need not keep all inputs alive.
	let calculate: (() => Next) | undefined = read;
	// A retained reader needs the last result, not callbacks that may close over
	// a request or database. Drop the reporting hook with the calculation.
	let report = options.onError;
	function remember(failure: unknown): void {
		failed = true;
		error = failure;
	}
	/** Preserve the last result and contain reporting failure independently of source state publication. */
	function update(): void {
		if (!calculate) return;
		try {
			cell.set(calculate());
		} catch (failure) {
			reportFailure({ onError: report }, failure, remember);
		}
	}
	try {
		for (const reader of owned) resources.use(reader.subscribe(update));
	} catch (failure) {
		// Release subscriptions already acquired. Keep both faults if rollback also fails.
		try {
			resources.dispose();
		} catch (cleanup) {
			throw new AggregateError([failure, cleanup], 'Reader subscription and cleanup failed.');
		}
		throw failure;
	}
	return Object.freeze({
		get revision() {
			return cell.reader.revision;
		},
		get changes() {
			return cell.reader.changes;
		},
		get closed() {
			return !calculate;
		},
		get error() {
			return failed ? error : cell.observerError;
		},
		get: () => cell.reader.get(),
		subscribe: cell.reader.subscribe,
		[Symbol.dispose]() {
			if (!calculate) return;
			calculate = undefined;
			report = undefined;
			resources.dispose();
		},
	});
}
