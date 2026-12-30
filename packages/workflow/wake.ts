/** In-memory notification latch. Saved rows, rather than this latch, own the work. @module */

import { createEventDispatcher, waitForEvent } from '@okikio/observables/events';

/** One observer's live notification state. A version change requests another database scan. */
export interface Wake {
	/** Increases on every notification. */
	readonly version: number;
	/** Record a change and release waiters. */
	notify(): void;
	/**
	 * Wait until the version moves past `previous`, `milliseconds` pass, or `signal` aborts. The
	 * first notice wakes an idle worker immediately. A burst shares the remaining coalescing interval.
	 */
	wait(previous: number, milliseconds: number, signal: AbortSignal): Promise<void>;
	/** Stop delivering notifications. */
	close(): void;
}

/** Minimum spacing between notification wakes while a worker waits for work. */
export const CoalesceMs = 5;

/**
 * Remember notifications received during a scan. A notification between scanning
 * and subscribing must cause another scan instead of waiting for the idle timer.
 * Observables owns the live subscription. Each wait cancels its losing timer.
 */
export function wake(coalesceMs: number = CoalesceMs): Wake {
	const events = createEventDispatcher<{ change: void }>();
	let version = 0;
	let nextWake = 0;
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
				if (notified && coalesceMs > 0) {
					const remaining = nextWake - performance.now();
					if (remaining > 0) await pause(remaining, signal);
					nextWake = performance.now() + coalesceMs;
				}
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

/** Cancellation removes the local observer's timer and listener; it never changes durable work. */
export function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const finish = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', abort);
			resolve();
		};
		const abort = () => {
			clearTimeout(timer);
			signal.removeEventListener('abort', abort);
			reject(signal.reason);
		};
		const timer = setTimeout(finish, milliseconds);
		signal.addEventListener('abort', abort, { once: true });
		if (signal.aborted) abort();
	});
}
