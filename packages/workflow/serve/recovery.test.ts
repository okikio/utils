/** Recovery spacing: idle runs at the idle interval, a kick runs it at the minimum spacing. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { recovery } from './recovery.ts';

describe('recovery timer', () => {
	it('runs at start, waits the idle interval, and runs early when kicked but not sooner than everyMs', async () => {
		const stop = new AbortController();
		const runs: number[] = [];
		const second = Promise.withResolvers<void>();
		const third = Promise.withResolvers<void>();
		const timer = recovery({
			recover: async () => {
				runs.push(performance.now());
				if (runs.length === 2) second.resolve();
				if (runs.length === 3) third.resolve();
			},
			everyMs: 30,
			idleMs: 10_000,
			signal: AbortSignal.any([stop.signal, AbortSignal.timeout(3000)]),
			recovered() {},
			failed() {},
		});
		try {
			await new Promise((resolve) => setTimeout(resolve, 60));
			expect(runs).toHaveLength(1);
			timer.kick();
			await Promise.race([second.promise, timer.done]);
			expect(runs).toHaveLength(2);
			// Kick as soon as the scan starts. Under load a fixed sleep can outlast the entire interval.
			timer.kick();
			await Promise.race([third.promise, timer.done]);
			expect(runs).toHaveLength(3);
			expect(runs[2]! - runs[1]!).toBeGreaterThanOrEqual(29);
		} finally {
			stop.abort();
			await timer.done;
		}
	});

	it('keeps the minimum spacing when every successful scan requests another', async () => {
		const stop = new AbortController();
		const runs: number[] = [];
		const timer = recovery({
			recover: async () => {
				runs.push(performance.now());
			},
			everyMs: 5,
			idleMs: 10_000,
			signal: AbortSignal.any([stop.signal, AbortSignal.timeout(3000)]),
			recovered() {
				if (runs.length === 21) stop.abort();
				else timer.kick();
			},
			failed(error) {
				throw error;
			},
		});
		await timer.done;
		expect(runs).toHaveLength(21);
		expect(runs[20]! - runs[0]!).toBeGreaterThanOrEqual(99);
	});

	it('keeps the minimum spacing after a scan fails, even when the claim loop asks again', async () => {
		const stop = new AbortController();
		const runs: number[] = [];
		const failures: number[] = [];
		const timer = recovery({
			recover: async () => {
				runs.push(performance.now());
				if (runs.length === 1) throw new Error('Store unavailable');
				stop.abort();
			},
			everyMs: 150,
			idleMs: 10_000,
			signal: AbortSignal.any([stop.signal, AbortSignal.timeout(3000)]),
			recovered() {},
			failed(_error, consecutive) {
				failures.push(consecutive);
				timer.kick();
			},
		});
		await timer.done;
		expect(failures).toEqual([1]);
		expect(runs).toHaveLength(2);
		expect(runs[1]! - runs[0]!).toBeGreaterThanOrEqual(149);
	});
});
