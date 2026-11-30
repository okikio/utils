/** Dominant-share cost and its bounded settle correction. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as cost from './cost.ts';

describe('cost', () => {
	it('charges the largest share of any dimension, at least 1', () => {
		expect(cost.cost({ proxy: 2, slot: 1 }, { proxy: 8, slot: 64 })).toBe(256);
		expect(cost.cost({ slot: 1 }, { slot: 1_000_000 })).toBe(1);
		expect(cost.cost({ slot: 4 }, { slot: 4 })).toBe(cost.Scale);
	});

	it('moves the charge toward held time, within 1 - charged and 8 * charged', () => {
		expect(cost.correct(100, 1000, 1000)).toBe(0);
		expect(cost.correct(100, 2000, 1000)).toBe(100);
		expect(cost.correct(100, 1_000_000, 1000)).toBe(800);
		expect(cost.correct(100, 0, 1000)).toBe(-99);
		expect(cost.average(undefined, 50)).toBe(50);
		expect(cost.average(100, 200)).toBe(120);
	});
});
