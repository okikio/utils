import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { scopesOf, sum } from './dispatches.ts';

describe('claim aggregates', () => {
	it('keeps the namespace and the first three scope levels of a leaf', () => {
		expect(scopesOf('band:3/acme/sales/emea/west/op/7')).toEqual(['', 'acme', 'acme/sales', 'acme/sales/emea']);
		expect(scopesOf('band:1/zed')).toEqual(['', 'zed']);
		expect(scopesOf(null)).toEqual(['']);
	});

	it('sums jobs, cost and whole-nanosecond waits per scope prefix', () => {
		const rows = sum([
			{ leaf: 'band:3/acme/sales', cost: 2, head: 1000.5 },
			{ leaf: 'band:3/acme', cost: 1, head: 1500 },
		], 2000);
		expect(rows).toEqual([
			{ scope: '', dispatched: 2, cost: 3, waitSum: 1_499_500_000, waitMax: 999_500_000 },
			{ scope: 'acme', dispatched: 2, cost: 3, waitSum: 1_499_500_000, waitMax: 999_500_000 },
			{ scope: 'acme/sales', dispatched: 1, cost: 2, waitSum: 999_500_000, waitMax: 999_500_000 },
		]);
		expect(sum([{ leaf: 'band:3/a', cost: 1, head: 3000 }], 2000)[0]!.waitMax).toBe(0);
	});
});
