/** Measure lifecycle overhead in one event loop, with no native hosts or application I/O. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as context from '@okikio/context';
import { direct, recover, supervised } from './fixtures/lifecycle.ts';

await using ctx = context.create({ id: 'tree-bench' });
const counts = [1, 16, 64];
group('start and join local workers', () => {
	bench('manual owner, $count workers', function* (state) {
		const count = state.get('count');
		yield async () => do_not_optimize(await direct(ctx, count));
	}).args('count', counts);
	bench('tree owner, $count workers', function* (state) {
		const count = state.get('count');
		yield async () => do_not_optimize(await supervised(ctx, count));
	}).args('count', counts);
});
group('start, recover and join local workers', () => {
	bench('$strategy, $count workers', function* (state) {
		const count = state.get('count');
		const strategy = state.get('strategy');
		yield async () => do_not_optimize(await recover(ctx, count, strategy));
	}).args({ strategy: ['one_for_one', 'one_for_all'], count: counts });
});
await run();
