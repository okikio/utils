/** Promise overhead for branch-preserving async composition; no parallel admission is implied. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as result from './mod.ts';
import * as asynchronous from './async.ts';

const counts = [1, 1000];
const outcomes = ['success', 'failed'];
const transform = async (n: number) => n * 3;
function input(outcome: string): result.Result<number, string> {
	return outcome === 'failed' ? result.fail('missing') : result.ok(2);
}
group('async result sequential calls', () => {
	bench('map ($count calls, $outcome)', function* (state) {
		const count = state.get('count');
		const value = input(state.get('outcome'));
		yield async () => {
			for (let i = 0; i < count; i++) do_not_optimize(await asynchronous.map(value, transform));
		};
	}).args({ outcome: outcomes, count: counts });
	bench('explicit async branch ($count calls, $outcome)', function* (state) {
		const count = state.get('count');
		const value = input(state.get('outcome'));
		yield async () => {
			for (let i = 0; i < count; i++) {
				do_not_optimize(await (async () => value.ok ? result.ok(await transform(value.value)) : value)());
			}
		};
	}).args({ outcome: outcomes, count: counts });
});
await run();
