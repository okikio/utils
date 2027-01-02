/** Exact arithmetic and locale formatting costs; native baselines state their reduced policy. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as arithmetic from './arithmetic.ts';
import * as formatting from './format.ts';
import { elapsedNanoseconds } from './conversion.ts';
import { from } from './units.ts';
import { temporal } from './temporal.ts';

const counts = [1, 1000];
const inputs = new Map(counts.map((count) => [count, Array.from({ length: count }, () => from('PT0.000000001S'))]));
group('exact elapsed sum', () => {
	bench('bounded bigint sum ($count prepared durations)', function* (state) {
		const values = inputs.get(state.get('count'))!;
		const options = { mode: 'elapsed' as const, maximumItems: values.length };
		yield () => do_not_optimize(arithmetic.sum(values, options));
	}).args('count', counts);
	bench('explicit bigint total without scan bound ($count prepared durations)', function* (state) {
		const values = inputs.get(state.get('count'))!;
		yield () => {
			let total = 0n;
			for (const value of values) total += elapsedNanoseconds(value);
			do_not_optimize(from(total, 'nanoseconds'));
		};
	}).args('count', counts);
});

const reference = temporal.ZonedDateTime.from('2026-03-08T00:00-05:00[America/New_York]');
const options = { mode: 'calendar' as const, relativeTo: reference, maximumItems: 2 };
group('calendar sum across DST including parsing and difference', () => {
	bench('bounded calendar sum', () => do_not_optimize(arithmetic.sum(['P1D', 'PT1H'], options)));
	bench(
		'native authored cursor steps',
		() => do_not_optimize(reference.until(reference.add('P1D').add('PT1H'), { largestUnit: 'day' })),
	);
});
const formatter = formatting.create({ locale: 'en-US', style: 'long', fallback: 'iso' });
const value = from('PT1H2M');
group(`duration formatting selected ${formatter.mode} host`, () => {
	bench('reused locale formatter', () => do_not_optimize(formatter.format(value)));
	bench(
		'cold locale formatter',
		() => do_not_optimize(formatting.format(value, { locale: 'en-US', style: 'long', fallback: 'iso' })),
	);
});
await run();
