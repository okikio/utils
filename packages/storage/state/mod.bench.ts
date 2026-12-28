/** Measure an in-memory conditional snapshot cycle, including validation and detached copies. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { memory } from './mod.ts';
import { SnapshotSchema } from '@okikio/context/state';

const counts = [1, 100, 10000];
const fixtures = new Map(counts.map((count) => {
	const payload = Array.from({ length: count }, (_, index) => index);
	const initial = SnapshotSchema.parse({ format: 1, contract: 'bench.v1', version: 'one', value: payload });
	const second = SnapshotSchema.parse({ ...initial, version: 'two' });
	const stale = { ...initial, version: 'stale' };
	/** A fresh slot makes every trial exercise first write, replacement, conflict and read. */
	const cycle = async function () {
		const slot = memory();
		await slot.save(initial, { expectedVersion: undefined });
		await slot.save(second, { expectedVersion: 'one' });
		await slot.save(stale, { expectedVersion: 'one' });
		const loaded = await slot.load();
		return loaded;
	};
	return [count, { cycle, initial, second }] as const;
}));

group('snapshot: create/replace/stale reject/read', () => {
	bench('atomic memory slot with validated detached envelopes, $count values', function* (state) {
		const { cycle } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await cycle());
	}).args('count', counts);
	bench('structuredClone cost reference: no validation or version arbitration, $count values', function* (state) {
		const { initial, second } = fixtures.get(state.get('count'))!;
		yield () => {
			do_not_optimize(structuredClone(initial));
			do_not_optimize(structuredClone(second));
			do_not_optimize(structuredClone(second));
		};
	}).args('count', counts);
});

await run();
