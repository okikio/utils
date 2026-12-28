/** Scan and retention costs for bounded lazy de-duplication, including an early-exit workload. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as iterable from './iterable.ts';

const counts = [1_000, 100_000];
// Each input has ten repeating keys or a distinct key for every value.
const inputs = new Map(counts.flatMap((count) =>
	[10, count].map((keys) => {
		const values = Array.from({ length: count }, (_, i) => i % keys);
		const options = { maximumItems: count, maximumKeys: keys };
		return [`${count} values ${keys} keys`, { values, options }] as const;
	})
));
const sizes = [...inputs.keys()];

group('unique', () => {
	bench('bounded iterator collected, $size', function* (state) {
		const { values, options } = inputs.get(state.get('size'))!;
		yield () => do_not_optimize([...iterable.unique(values, (v) => v, options)]);
	}).args('size', sizes);
	bench('native Set collected without bounds, $size', function* (state) {
		const { values } = inputs.get(state.get('size'))!;
		yield () => do_not_optimize([...new Set(values)]);
	}).args('size', sizes);
});

const sequences = new Map(counts.map((count) => [count, Array.from({ length: count }, (_, i) => i)]));
group('first chunk', () => {
	bench('lazy chunk plus early close, $count values', function* (state) {
		const values = sequences.get(state.get('count'))!;
		yield () => {
			for (const chunk of iterable.chunk(values, 64)) {
				do_not_optimize(chunk);
				break;
			}
		};
	}).args('count', counts);
	bench('native slice and freeze, $count values', function* (state) {
		const values = sequences.get(state.get('count'))!;
		yield () => do_not_optimize(Object.freeze(values.slice(0, 64)));
	}).args('count', counts);
});

await run();
