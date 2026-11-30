/** Recovery spacing: idle runs at the idle interval, a kick runs it at the minimum spacing. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { recovery } from './recovery.ts';

describe('recovery timer', () => {
	it('runs at start, waits the idle interval, and runs early when kicked but not sooner than everyMs', async () => {
		const stop = new AbortController();
		const runs: number[] = [];
		const started = performance.now();
		const timer = recovery({
			recover: async () => {
				runs.push(performance.now() - started);
			},
			everyMs: 30,
			idleMs: 10_000,
			signal: stop.signal,
			recovered() {},
			failed() {},
		});
		await new Promise((resolve) => setTimeout(resolve, 60));
		expect(runs).toHaveLength(1);
		timer.kick();
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(runs).toHaveLength(2);
		timer.kick();
		await new Promise((resolve) => setTimeout(resolve, 2));
		expect(runs).toHaveLength(2);
		await new Promise((resolve) => setTimeout(resolve, 60));
		expect(runs).toHaveLength(3);
		expect(runs[2]! - runs[1]!).toBeGreaterThanOrEqual(29);
		stop.abort();
		await timer.done;
	});
});
