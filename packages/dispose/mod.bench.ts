import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
/** Measure reverse cleanup with an equivalent successful finally-loop reference; errors are a separate workload. */
import { DisposableStack } from './mod.ts';

function cycle(count: number, stack: boolean, fail = false): number {
	const order: number[] = [];
	let failure: unknown;
	const defect = fail ? new Error('cleanup') : undefined;
	const callbacks = Array.from({ length: count }, (_, index) => () => {
		order.push(index);
		if (fail && index === 0) throw defect;
	});
	if (stack) {
		const owned = new DisposableStack();
		for (const callback of callbacks) owned.defer(callback);
		try {
			owned.dispose();
		} catch (error) {
			if (!fail || !(error instanceof Error)) throw error;
			failure = error;
		}
	} else {
		try {
			/* Work finishes before the finally-owned cleanup. */
		} finally {
			for (const callback of callbacks.toReversed()) {
				try {
					callback();
				} catch (error) {
					failure = error;
				}
			}
		}
	}
	if (!fail && failure !== undefined) throw failure;
	return order.length;
}

const sizes = [1, 32, 1024];
group('dispose including registration', () => {
	bench('stack successful cleanup ($callbacks callbacks)', function* (state) {
		const callbacks = state.get('callbacks');
		yield () => do_not_optimize(cycle(callbacks, true));
	}).args('callbacks', sizes);
	bench('explicit finally-loop successful cleanup ($callbacks callbacks)', function* (state) {
		const callbacks = state.get('callbacks');
		yield () => do_not_optimize(cycle(callbacks, false));
	}).args('callbacks', sizes);
	bench('stack cleanup with one error ($callbacks callbacks)', function* (state) {
		const callbacks = state.get('callbacks');
		yield () => do_not_optimize(cycle(callbacks, true, true));
	}).args('callbacks', sizes);
});
await run();
