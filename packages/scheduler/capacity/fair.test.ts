/** A fair pool serves waiting tenants by weight, not by arrival, and keeps the atomic lease rules of capacity. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as fair from './fair.ts';

describe('fair capacity pool', () => {
	it('serves a tenant with one request before most of a tenant with many earlier requests', async () => {
		const pool = fair.create({ slot: 1 }, { sweep: { every: 0 } });
		const first = await fair.acquire(pool, { scope: 'bulk', demand: { slot: 1 } });
		const order: string[] = [];
		const requests = [...Array.from({ length: 8 }, (_, index) => `bulk${index}`), 'small0'];
		const leases = requests.map((name) =>
			fair.acquire(pool, { scope: name.replace(/\d+$/, ''), demand: { slot: 1 } }).then((lease) => {
				order.push(name);
				queueMicrotask(() => lease.release());
				return lease;
			})
		);
		first.release();
		await Promise.all(leases);
		// In arrival order, small0 would be last. Fair order starts it within the first two turns.
		expect(order.indexOf('small0')).toBeLessThanOrEqual(1);
		expect(order.filter((name) => name.startsWith('bulk'))).toEqual(requests.slice(0, 8));
		expect(fair.snapshot(pool).available).toEqual({ slot: 1 });
	});

	it('splits starts by weight while both tenants wait', async () => {
		const pool = fair.create({ slot: 1 }, { now: () => 0, sweep: { every: 0 } });
		fair.configure(pool, 'a', { weight: 3000 });
		const hold = await fair.acquire(pool, { scope: 'a', demand: { slot: 1 } });
		const order: string[] = [];
		const leases: Promise<fair.FairLeaseType>[] = [];
		for (let index = 0; index < 40; index++) {
			for (const scope of ['a', 'b']) {
				leases.push(
					fair.acquire(pool, { scope, demand: { slot: 1 } }).then((lease) => {
						order.push(scope);
						queueMicrotask(() => lease.release());
						return lease;
					}),
				);
			}
		}
		hold.release();
		await Promise.all(leases);
		const head = order.slice(0, 40);
		const a = head.filter((scope) => scope === 'a').length;
		expect(a).toBeGreaterThanOrEqual(28);
		expect(a).toBeLessThanOrEqual(32);
	});

	it('reserves every unit together and never above the limits', async () => {
		const pool = fair.create({ browser: 2, upload: 4 });
		const big = await fair.acquire(pool, { scope: 'x', demand: { browser: 1, upload: 3 } });
		expect(fair.tryAcquire(pool, { scope: 'y', demand: { browser: 1, upload: 2 } })).toBeUndefined();
		const small = fair.tryAcquire(pool, { scope: 'y', demand: { browser: 1, upload: 1 } });
		expect(small).toBeDefined();
		expect(fair.snapshot(pool).available).toEqual({ browser: 0, upload: 0 });
		big.release();
		big.release();
		await small![Symbol.asyncDispose]();
		expect(fair.snapshot(pool).available).toEqual({ browser: 2, upload: 4 });
	});

	it('does not let tryAcquire pass a waiting request', async () => {
		const pool = fair.create({ slot: 2 });
		const held = await fair.acquire(pool, { scope: 'a', demand: { slot: 2 } });
		const waiting = fair.acquire(pool, { scope: 'b', demand: { slot: 2 } });
		held.release();
		const lease = await waiting;
		const blocked = fair.acquire(pool, { scope: 'c', demand: { slot: 2 } });
		expect(fair.tryAcquire(pool, { scope: 'd', demand: {} })).toBeUndefined();
		lease.release();
		(await blocked).release();
	});

	it('rejects impossible requests before they wait', async () => {
		const pool = fair.create({ slot: 1 });
		await expect(fair.acquire(pool, { scope: 'a', demand: { memory: 1 } })).rejects.toBeInstanceOf(RangeError);
		await expect(fair.acquire(pool, { scope: 'a', demand: { slot: 2 } })).rejects.toBeInstanceOf(RangeError);
		await expect(fair.acquire(pool, { scope: 'a', demand: { slot: -1 } })).rejects.toBeInstanceOf(TypeError);
		await expect(fair.acquire(pool, { scope: 'a//b', demand: { slot: 1 } })).rejects.toThrow();
		expect(fair.snapshot(pool).queuedRequests).toBe(0);
	});

	it('removes a cancelled waiter and keeps its reason', async () => {
		const pool = fair.create({ slot: 1 }, { maximumPending: 1 });
		const held = await fair.acquire(pool, { scope: 'a', demand: { slot: 1 } });
		const controller = new AbortController();
		const pending = fair.acquire(pool, { scope: 'b', demand: { slot: 1 }, id: 'b1' }, controller.signal);
		const rejected = expect(pending).rejects.toBe('stopped');
		expect(fair.explain(pool, 'b1')).toMatchObject({ state: 'queued', blocked: { reason: 'capacity' } });
		await expect(fair.acquire(pool, { scope: 'c', demand: { slot: 1 } })).rejects.toBeInstanceOf(
			fair.AdmissionWaitLimitError,
		);
		controller.abort('stopped');
		await rejected;
		expect(fair.explain(pool, 'b1')).toEqual({ state: 'unknown' });
		held.release();
		expect(fair.snapshot(pool)).toMatchObject({ queuedRequests: 0, available: { slot: 1 } });
	});

	it('wakes a waiter that a scope rate holds back', async () => {
		const pool = fair.create({ slot: 4 });
		fair.configure(pool, 'api', { rate: { perSecond: 50, burst: 1 } });
		const first = await fair.acquire(pool, { scope: 'api', demand: { slot: 1 } });
		const started = performance.now();
		const second = await fair.acquire(pool, { scope: 'api', demand: { slot: 1 } });
		// One start per 20 ms after the burst; allow timer slack.
		expect(performance.now() - started).toBeGreaterThanOrEqual(10);
		first.release();
		second.release();
	});

	it('reports a lowered band and the wait time', async () => {
		const pool = fair.create({ slot: 1 });
		const lease = await fair.acquire(pool, { scope: 'a', band: 1, demand: { slot: 1 } });
		expect(lease.band).toBe(3);
		expect(lease.waitedMs).toBeGreaterThanOrEqual(0);
		lease.release();
		fair.configure(pool, 'a', { topBand: 1 });
		const granted = await fair.acquire(pool, { scope: 'a', band: 1, demand: { slot: 1 } });
		expect(granted.band).toBe(1);
		granted.release();
	});
});
