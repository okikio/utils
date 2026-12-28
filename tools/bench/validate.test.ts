/** Independent fault controls prevent empty or malformed timing output from testing. */
import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { measurements, validateMitata } from '#tools/bench/validate.ts';

/** A hand-authored population has independently known extrema, percentiles and mean. */
function valid() {
	return {
		benchmarks: [{
			runs: [{ stats: { min: 1, max: 3, p25: 1, p50: 2, p75: 3, p99: 3, p999: 3, avg: 2, samples: [1, 1, 2, 3, 3] } }],
		}],
	};
}
describe('native benchmark evidence', () => {
	it('pairs each expanded run with its own mean and leaves duplicate detection to the caller', () => {
		const { stats } = valid().benchmarks[0]!.runs[0]!;
		const other = { ...stats, min: 3, p25: 3, p50: 3, avg: 3, samples: [3, 3, 3] };
		const repeated = { name: 'Utils: api', stats };
		const runs = [repeated, { name: 'Hono: api', stats: other }, repeated];
		expect(measurements({ benchmarks: [{ alias: '$candidate: api', runs }] })).toEqual([
			{ name: 'Utils: api', avg: 2 },
			{ name: 'Hono: api', avg: 3 },
			{ name: 'Utils: api', avg: 2 },
		]);
		expect(() => measurements(valid())).toThrow('Missing comparison name');
	});
	it('accepts timing evidence without requiring any particular performance', () => {
		expect(() => validateMitata(valid())).not.toThrow();
	});
	it('rejects empty, missing, failed and contradictory timing evidence', () => {
		for (
			const value of [
				null,
				{},
				{ benchmarks: [] },
				{ benchmarks: [{ runs: [] }] },
				{
					benchmarks: [{
						runs: [{ stats: { min: 0, max: 1, p25: 0, p50: 1, p75: 1, p99: 1, p999: 1, avg: 0, samples: [0, 0, 0] } }],
					}],
				},
				{ benchmarks: [{ runs: [{ error: { message: 'workload failed' }, stats: {} }] }] },
				{
					benchmarks: [{
						runs: [{ stats: { min: 1, max: 3, p25: 1, p50: 2, p75: 3, p99: 3, p999: 3, avg: 2, samples: [4] } }],
					}],
				},
				{
					benchmarks: [{
						runs: [{ stats: { min: 1, max: 3, p25: 1, p50: 2, p75: 3, p99: 3, p999: 3, avg: 2, samples: [] } }],
					}],
				},
			]
		) expect(() => validateMitata(value)).toThrow();
	});
});
