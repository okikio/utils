import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { wake } from './wake.ts';

describe('worker wake-up ownership', () => {
	it('remembers a notification between scanning and waiting', async () => {
		const changes = wake();
		try {
			const beforeScan = changes.version;
			changes.notify();
			await changes.wait(beforeScan, 60_000, AbortSignal.timeout(100));
			expect(changes.version).toBe(beforeScan + 1);
		} finally {
			changes.close();
		}
	});
	it('releases the timer when notified and permits another wait', async () => {
		const changes = wake();
		try {
			const waiting = changes.wait(changes.version, 60_000, AbortSignal.timeout(1000));
			changes.notify();
			await waiting;
			await changes.wait(changes.version, 1, new AbortController().signal);
		} finally {
			changes.close();
		}
	});
	it('waits a short moment after a notice so a burst wakes the worker once', async () => {
		const changes = wake(20);
		try {
			const before = changes.version;
			const waiting = changes.wait(before, 60_000, AbortSignal.timeout(1000));
			const started = performance.now();
			changes.notify();
			// More notices inside the coalescing window join the same wake-up.
			setTimeout(() => {
				for (let index = 0; index < 999; index++) changes.notify();
			}, 5);
			await waiting;
			expect(performance.now() - started).toBeGreaterThanOrEqual(19);
			expect(changes.version).toBe(before + 1000);
		} finally {
			changes.close();
		}
	});
	it('releases the subscription on shutdown', async () => {
		const changes = wake();
		try {
			const stop = new AbortController();
			const waiting = changes.wait(changes.version, 60_000, stop.signal);
			stop.abort();
			await waiting;
			changes.notify();
		} finally {
			changes.close();
		}
	});
});
