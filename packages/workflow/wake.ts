/** Worker-local notification latch. Saved rows, rather than this latch, own the work. @module */

import { createEventDispatcher, waitForEvent } from '@okikio/observables/events';
import { pause } from './client.ts';

/** One worker's live notification state. A version change requests another database scan. */
export interface Wake {
	/** Increases on every notification. */
	readonly version: number;
	/** Record a change and release waiters. */
	notify(): void;
	/**
	 * Wait until the version moves past `previous`, `milliseconds` pass, or `signal` aborts. After a notification it
	 * waits `coalesceMs` more, so a burst of notices (1,000 inserts in one moment) causes one scan, not many.
	 */
	wait(previous: number, milliseconds: number, signal: AbortSignal): Promise<void>;
	/** Stop delivering notifications. */
	close(): void;
}

/** Default extra wait after a notification, so a burst of notices wakes a worker once. */
export const CoalesceMs = 5;

/**
 * Remember notifications received during a scan. A notification between scanning
 * and subscribing must cause another scan instead of waiting for the idle timer.
 * Observables owns the live subscription. Each wait cancels its losing timer.
 */
export function wake(coalesceMs: number = CoalesceMs): Wake {
	const events = createEventDispatcher<{ change: void }>();
	let version = 0;
	return {
		get version() {
			return version;
		},
		notify() {
			version++;
			events.emit('change', undefined);
		},
		async wait(previous: number, milliseconds: number, signal: AbortSignal): Promise<void> {
			if (previous !== version || milliseconds <= 0 || signal.aborted) return;
			const stop = new AbortController();
			try {
				const combined = AbortSignal.any([signal, stop.signal]);
				const changed = waitForEvent(events, 'change', { signal: combined }).then(() => true);
				const notified = await Promise.race([changed, pause(milliseconds, combined).then(() => false)]);
				if (notified && coalesceMs > 0) await pause(coalesceMs, signal);
			} catch (error) {
				if (!signal.aborted) throw error;
			} finally {
				stop.abort();
			}
		},
		close() {
			events.close();
		},
	};
}
