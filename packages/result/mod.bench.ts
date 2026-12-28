/** Cost of ordered aggregation and stopping at the first expected failure, with an explicit-loop baseline. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as result from '@okikio/result';

// Positions depend on the size. Keep all three failure cases even when they coincide at index zero.
const counts = [1, 100, 10_000];
const positions = ['none', 'first', 'middle', 'last'] as const;
function prepare(count: number, position: typeof positions[number]) {
	const indices = { none: -1, first: 0, middle: Math.floor(count / 2), last: count - 1 };
	const failure = result.fail('missing');
	const values = Array.from({ length: count }, (_, index) => index === indices[position] ? failure : result.ok(index));
	/** Same output allocation, ordering, freeze and failure identity. Input is a finite array. */
	function reference(): result.Result<readonly number[], string> {
		const output: number[] = [];
		for (const value of values) {
			if (!value.ok) return value;
			output.push(value.value);
		}
		return result.ok(Object.freeze(output));
	}
	return { values, reference };
}
group('ordered result aggregation', () => {
	bench('all ($count items, failure: $position)', function* (state) {
		const { values } = prepare(state.get('count'), state.get('position'));
		yield () => do_not_optimize(result.all(values));
	}).args({ position: [...positions], count: counts });
	bench('equivalent explicit loop ($count items, failure: $position)', function* (state) {
		const { reference } = prepare(state.get('count'), state.get('position'));
		yield () => do_not_optimize(reference());
	}).args({ position: [...positions], count: counts });
});
await run();
