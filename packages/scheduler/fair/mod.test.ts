/** Fair picks, limits, bands and explanations of the in-memory scheduler. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as fair from './mod.ts';
import type { FairOptionsType, LeaseType } from './types.ts';

/** A scheduler with a clock the test moves. */
function setup(options: Partial<FairOptionsType> = {}) {
	const clock = { now: 0 };
	const scheduler = fair.create<string>({ capacity: { slot: 1000 }, now: () => clock.now, ...options });
	let next = 0;
	const add = (scope: string, extra: Partial<Parameters<typeof scheduler.add>[0]> = {}) => {
		const id = extra.id ?? `${scope}#${next++}`;
		scheduler.add({ id, scope, value: scope, ...extra });
		return id;
	};
	/** Take one at a time and settle at once, `count` times; return the scopes taken. */
	const run = (count: number, holder = {}) => {
		const scopes: string[] = [];
		for (let index = 0; index < count; index++) {
			const [lease] = scheduler.take(holder, 1);
			if (lease === undefined) break;
			scopes.push(lease.item.scope);
			scheduler.settle(lease, 10);
		}
		return scopes;
	};
	return { clock, scheduler, add, run };
}

const tally = (values: readonly string[]) => {
	const counts: Record<string, number> = {};
	for (const value of values) counts[value] = (counts[value] ?? 0) + 1;
	return counts;
};

describe('fair picks', () => {
	it('does not make one tenant wait behind another tenant’s backlog', () => {
		const { add, run } = setup();
		for (let index = 0; index < 1000; index++) add('acme');
		add('zed');
		expect(run(2)).toContain('zed');
	});

	it('splits picks by weight among backlogged siblings, and applies a weight change at once', () => {
		const { scheduler, add, run } = setup();
		scheduler.configure('a', { weight: 3000 });
		for (let index = 0; index < 400; index++) add('a'), add('b');
		expect(tally(run(100))).toEqual({ a: 75, b: 25 });
		scheduler.configure('a', { weight: 1000 });
		expect(tally(run(100))).toEqual({ a: 50, b: 50 });
	});

	it('backtracks out of a subtree with nothing runnable', () => {
		// acme sorts first by pass and has ready work, but every child is at maxActive. The pick must go back up
		// and take zed instead of returning nothing.
		const { scheduler, add } = setup();
		scheduler.configure('acme/a', { maxActive: 0 });
		scheduler.configure('acme/b', { paused: true });
		add('acme/a'), add('acme/b'), add('zed');
		const taken = scheduler.take({}, 5);
		expect(taken.map((lease) => lease.item.scope)).toEqual(['zed']);
		expect(scheduler.explain('acme/a#0')).toMatchObject({ blocked: { reason: 'maxActive', path: ['acme', 'a'] } });
		expect(scheduler.explain('acme/b#1')).toMatchObject({ blocked: { reason: 'paused', path: ['acme', 'b'] } });
	});

	it('runs items queued at an inner scope beside its children, in proportion', () => {
		const { add, run } = setup();
		for (let index = 0; index < 200; index++) add('acme'), add('acme/sales');
		const counts = tally(run(100));
		expect(counts).toEqual({ acme: 50, 'acme/sales': 50 });
	});

	it('takes continue work before start work in one leaf', () => {
		const { scheduler, add } = setup();
		add('a', { id: 'new' });
		add('a', { id: 'resume', class: 'continue' });
		expect(scheduler.take({}, 2).map((lease) => lease.item.id)).toEqual(['resume', 'new']);
	});

	it('walks only into lanes the holder serves', () => {
		const { scheduler, add } = setup();
		add('a', { id: 'chromium', lane: 'chromium' });
		add('b', { id: 'camoufox', lane: 'camoufox' });
		expect(scheduler.take({ lanes: ['camoufox'] }, 5).map((lease) => lease.item.id)).toEqual(['camoufox']);
	});

	it('gives an idle scope no saved credit when it returns', () => {
		const { add, run } = setup();
		add('b');
		for (let index = 0; index < 2000; index++) add('a');
		run(1000);
		for (let index = 0; index < 100; index++) add('b');
		const counts = tally(run(20));
		expect(counts.b).toBeLessThanOrEqual(11);
		expect(counts.b).toBeGreaterThanOrEqual(9);
	});

	it('skips an item whose demand does not fit and takes one that does', () => {
		const { scheduler, add } = setup({ capacity: { slot: 10, tab: 2 } });
		add('a', { id: 'big', demand: { tab: 2 } });
		add('b', { id: 'small', demand: { slot: 1 } });
		expect(scheduler.take({ free: { slot: 10, tab: 1 } }, 2).map((lease) => lease.item.id)).toEqual(['small']);
		expect(() => add('c', { demand: { gpu: 1 } })).toThrow(fair.FairItemError);
		expect(() => add('c', { demand: { tab: 3 } })).toThrow(fair.FairItemError);
	});
});

describe('limits', () => {
	it('never lets a child limit above its parent take effect', () => {
		const { scheduler, add } = setup();
		scheduler.configure('acme', { maxActive: 2 });
		scheduler.configure('acme/a', { maxActive: 10 });
		for (let index = 0; index < 10; index++) add('acme/a');
		expect(scheduler.take({}, 10)).toHaveLength(2);
	});

	it('passes inherited limits down to every descendant that sets none', () => {
		const { scheduler, add } = setup();
		scheduler.configure('acme', { inherit: { maxActive: 1 } });
		scheduler.configure('acme/c', { maxActive: 3 });
		for (let index = 0; index < 5; index++) add('acme/a'), add('acme/b'), add('acme/c');
		expect(tally(scheduler.take({}, 20).map((lease) => lease.item.scope))).toEqual({
			'acme/a': 1,
			'acme/b': 1,
			'acme/c': 3,
		});
	});

	it('limits starts with a rate and reports when it is due', () => {
		const { clock, scheduler, add } = setup();
		scheduler.configure('a', { rate: { perSecond: 1, burst: 2 } });
		for (let index = 0; index < 5; index++) add('a');
		expect(scheduler.take({}, 5)).toHaveLength(2);
		expect(scheduler.explain('a#2')).toMatchObject({ blocked: { reason: 'rate', until: 1000 } });
		clock.now = 1000;
		expect(scheduler.take({}, 5)).toHaveLength(1);
	});

	it('holds work by shared constraint keys across scopes', () => {
		const { scheduler, add } = setup();
		scheduler.configureConstraint('host:example.com', { maxActive: 1 });
		add('a', { constraints: ['host:example.com'] });
		add('b', { constraints: ['host:example.com'] });
		const [lease] = scheduler.take({}, 5) as LeaseType<string>[];
		expect(lease).toBeDefined();
		const other = lease!.item.scope === 'a' ? 'b#1' : 'a#0';
		expect(scheduler.explain(other)).toMatchObject({ blocked: { reason: 'constraint', key: 'host:example.com' } });
		scheduler.settle(lease!, 10);
		expect(scheduler.take({}, 5)).toHaveLength(1);
	});

	it('picks a scope below its floor first and holds one at its ceiling while others have work', () => {
		const { scheduler, add } = setup();
		scheduler.configure('a', { floor: 500 });
		scheduler.configure('b', { weight: 9000 });
		for (let index = 0; index < 100; index++) add('a'), add('b');
		// Leases stay held, so shares are of live leases: a gets about half despite b's weight.
		const held = tally(scheduler.take({}, 40).map((lease) => lease.item.scope));
		expect(held.a).toBeGreaterThanOrEqual(19);
		const { scheduler: capped, add: addCapped } = setup();
		capped.configure('a', { ceiling: 250 });
		for (let index = 0; index < 100; index++) addCapped('a'), addCapped('b');
		const shares = tally(capped.take({}, 40).map((lease) => lease.item.scope));
		expect(shares.a).toBeLessThanOrEqual(11);
		expect(() => scheduler.configure('c', { floor: 600 })).toThrow(fair.FairPolicyError);
	});
});

describe('bands', () => {
	it('weights bands 64:16:4:2:1 so the last band still runs', () => {
		const { scheduler, add, run } = setup();
		scheduler.configure('t', { topBand: 1 });
		for (let index = 0; index < 1000; index++) {
			add('t', { band: 1 });
			add('t', { band: 5 });
		}
		const bands = run(650).length;
		expect(bands).toBe(650);
		const remaining = scheduler.snapshot().root.children;
		// 650 picks at 64:1 take about 10 from band 5.
		const band5 = remaining.find((node) => node.path[0] === 'band:5')!;
		expect(1000 - band5.backlog).toBeGreaterThanOrEqual(8);
		expect(1000 - band5.backlog).toBeLessThanOrEqual(12);
	});

	it('lowers a priority above the scope’s top band and reports it', () => {
		const { scheduler, add } = setup();
		const id = add('t', { band: 1 });
		expect(scheduler.explain(id)).toMatchObject({ band: 3, lowered: { from: 1, to: 3 } });
		scheduler.configure('granted', { topBand: 1 });
		scheduler.configure('granted/child', { topBand: 2 });
		expect(scheduler.explain(add('granted', { band: 1 }))).toMatchObject({ band: 1 });
		expect(scheduler.explain(add('granted/child', { band: 1 }))).toMatchObject({ band: 2 });
	});

	it('with strict bands, takes the first band first and promotes waiting items', () => {
		const { clock, scheduler, add } = setup({ bands: 'strict', promoteAfterMs: 1000, sweep: { every: 0 } });
		scheduler.configure('t', { topBand: 1 });
		const late = add('t', { band: 5 });
		for (let index = 0; index < 50; index++) add('t', { band: 1 });
		expect(scheduler.take({}, 10).every((lease) => lease.band === 1)).toBe(true);
		for (let step = 1; step <= 4; step++) {
			clock.now = step * 1000;
			scheduler.take({}, 0);
		}
		expect(scheduler.explain(late)).toMatchObject({ band: 1 });
	});
});

describe('starvation sweep', () => {
	it('takes an item older than the age limit within one sweep period', () => {
		const make = (every: number) => {
			// Strict bands with no promotion: fair picks alone would never reach band 5 while band 1 has work.
			const { clock, scheduler, add } = setup({
				bands: 'strict',
				promoteAfterMs: 1e12,
				sweep: { every, ageLimitMs: 60_000 },
			});
			scheduler.configure('t', { topBand: 1 });
			add('t', { id: 'old', band: 5 });
			for (let index = 0; index < 100; index++) add('t', { band: 1 });
			clock.now = 61_000;
			const ids: string[] = [];
			for (let index = 0; index < 16; index++) {
				const [lease] = scheduler.take({}, 1);
				ids.push(lease!.item.id);
				scheduler.settle(lease!, 1);
			}
			return ids;
		};
		expect(make(16)).toContain('old');
		expect(make(0)).not.toContain('old');
	});
});

describe('settle', () => {
	it('charges a long-running scope more, within the clamp', () => {
		const { scheduler, add } = setup();
		for (let index = 0; index < 200; index++) add('slow'), add('fast');
		const taken: string[] = [];
		for (let index = 0; index < 100; index++) {
			const [lease] = scheduler.take({}, 1);
			taken.push(lease!.item.scope);
			scheduler.settle(lease!, lease!.item.scope === 'slow' ? 40 : 10);
		}
		const counts = tally(taken);
		expect(counts.fast!).toBeGreaterThan(counts.slow! * 2);
		expect(() => scheduler.settle({ ...scheduler.take({}, 1)[0]! }, 1)).toThrow(fair.FairLeaseError);
	});
});

describe('scheduler wakeups', () => {
	it('waits for a release instead of polling an unrelated rate', () => {
		const { scheduler, add } = setup({ capacity: { slot: 1 } });
		scheduler.configure('idle', { rate: { perSecond: 1000, burst: 1 } });
		add('active');
		const [held] = scheduler.take({}, 1);
		add('another');
		expect(scheduler.nextReady()).toBeUndefined();
		scheduler.settle(held!, 1);
		expect(scheduler.nextReady()).toBe(0);
	});

	it('uses the latest blocking rate per item and the earliest start across items', () => {
		const { scheduler, add } = setup();
		scheduler.configure('api', { rate: { perSecond: 10, burst: 1 } });
		scheduler.configureConstraint('key', { rate: { perSecond: 2, burst: 1 } });
		add('api', { constraints: ['key'] });
		scheduler.take({}, 1);
		add('api', { constraints: ['key'] });
		expect(scheduler.nextReady()).toBe(500);
		add('api');
		expect(scheduler.nextReady()).toBe(100);
		scheduler.configure('api', { paused: true });
		expect(scheduler.nextReady()).toBeUndefined();
	});
});
