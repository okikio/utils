/** GCRA allows a burst after idle time, then the average rate. @module */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as gcra from './gcra.ts';

describe('gcra', () => {
	it('allows burst starts at once, then one per emission interval', () => {
		const rate = { perSecond: 2, burst: 3 };
		const state = { tat: -Infinity };
		for (let index = 0; index < 3; index++) {
			expect(gcra.due(state, rate, 0)).toBeLessThanOrEqual(0);
			gcra.spend(state, rate, 0);
		}
		expect(gcra.due(state, rate, 0)).toBe(500);
		gcra.spend(state, rate, 500);
		expect(gcra.due(state, rate, 500)).toBe(1000);
		// A long idle period refills the burst but never more than it.
		expect(gcra.due(state, rate, 60_000)).toBeLessThanOrEqual(60_000);
	});

	it('rejects rates that never allow a start', () => {
		expect(() => gcra.assertRate({ perSecond: 0, burst: 1 })).toThrow(RangeError);
		expect(() => gcra.assertRate({ perSecond: 1, burst: 0 })).toThrow(RangeError);
	});
});
