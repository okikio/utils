import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
/** Portable inspection acquires nothing; primitive feature checks omit the complete diagnostic snapshot. */
import { inspect } from './inspect.ts';

const sizes = [1, 1000];
group('runtime inspection', () => {
	bench('complete frozen evidence ($snapshots snapshots)', function* (state) {
		const snapshots = state.get('snapshots');
		yield () => {
			for (let index = 0; index < snapshots; index++) do_not_optimize(inspect());
		};
	}).args('snapshots', sizes);
	bench('primitive stream feature checks only ($snapshots snapshots)', function* (state) {
		const snapshots = state.get('snapshots');
		yield () => {
			for (let index = 0; index < snapshots; index++) {
				do_not_optimize(typeof ReadableStream === 'function' && typeof WritableStream === 'function');
			}
		};
	}).args('snapshots', sizes);
});
await run();
