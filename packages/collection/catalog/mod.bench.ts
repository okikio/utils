/** Compare exact catalog lookup with Map for the same IDs; Map omits definition conflict guards. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as catalog from './mod.ts';

const counts = [10, 1_000, 100_000];
const lookups = new Map(counts.map((count) => {
	const definitions = Object.fromEntries(
		Array.from({ length: count }, (_, index) => ['key' + index, Object.freeze({ id: 'key' + index, kind: 'asset' })]),
	);
	const selected = catalog.create('bench', definitions);
	const map = new Map(Object.entries(definitions));
	const key = 'key' + (count - 1);
	return [count, { selected, map, key }] as const;
}));

group('catalog warm exact-ID lookup', () => {
	bench('catalog lookup, $count definitions', function* (state) {
		const { selected, key } = lookups.get(state.get('count'))!;
		yield () => do_not_optimize(catalog.get(selected, key));
	}).args('count', counts);
	bench('Map lookup only, no definition guards, $count definitions', function* (state) {
		const { map, key } = lookups.get(state.get('count'))!;
		yield () => do_not_optimize(map.get(key));
	}).args('count', counts);
});

await run();
