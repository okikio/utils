import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
/** Forwarded functions must preserve behavior and identity; cold imports and bundles are separate root measurements. */
import * as focused from '@okikio/duration';
import * as facade from './duration.ts';

const counts = [1, 1000];
const inputs = new Map(counts.map((count) => [count, Array.from({ length: count }, (_, index) => focused.ms(index))]));
function total(values: readonly ReturnType<typeof focused.ms>[], forwarded: boolean): number {
	let sum = 0;
	for (const value of values) sum += (forwarded ? facade : focused).elapsed(value);
	return sum;
}
group('facade fixed-unit conversions, same function identity', () => {
	bench('focused public entry ($count conversions)', function* (state) {
		const values = inputs.get(state.get('count'))!;
		yield () => do_not_optimize(total(values, false));
	}).args('count', counts);
	bench('forwarded public entry ($count conversions)', function* (state) {
		const values = inputs.get(state.get('count'))!;
		yield () => do_not_optimize(total(values, true));
	}).args('count', counts);
});
await run();
