/** Adapt a synchronous reader to the existing Observable operators. @module */
import { Observable } from '@okikio/observables/observable';
import type { Reader } from './cell.ts';

/**
 * Emit the current value at subscription time, then each new value until the
 * reader closes. A late subscriber gets the last value once and completes.
 * Use reader.changes instead to skip the initial value and see each revision.
 *
 * @example
 * ```ts
 * import * as state from '@okikio/context/state';
 * import { map, pipe } from '@okikio/observables';
 * using pages = state.create(1);
 * const lines = pipe(state.values(pages.reader), map((n) => n + ' pages'));
 * const done = lines.forEach((line) => console.log(line));
 * pages.set(2);
 * pages[Symbol.dispose]();
 * await done;
 * ```
 */
export function values<Value>(reader: Reader<Value>): Observable<Value> {
	return new Observable<Value>((observer) => {
		// Read before acquiring a subscription. A custom reader that throws
		// during get() must not leave a listener behind.
		const current = reader.get();
		// Subscribe before delivering the first value. The subscriber may
		// write another value in response. That update must reach it too.
		let starting = true;
		const subscription = reader.changes.subscribe({
			next(change) {
				observer.next(change.value);
			},
			complete() {
				// An already closed source completes inside subscribe().
				if (!starting) observer.complete();
			},
			error(error) {
				observer.error(error);
			},
		});
		observer.next(current);
		starting = false;
		if (subscription.closed) observer.complete();
		return subscription;
	});
}
