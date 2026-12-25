import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
/** Measure reverse cleanup with an equivalent successful finally-loop reference; errors are a separate workload. */
import { DisposableStack } from './mod.ts';
for (const count of [1, 32, 1024]) {
	const cycle = function (stack: boolean, fail = false): number {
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
	};
	group(`dispose ${count} callbacks including registration`, () => {
		bench('stack successful cleanup', () => do_not_optimize(cycle(true)));
		bench('explicit finally-loop successful cleanup', () => do_not_optimize(cycle(false)));
		bench('stack cleanup with one error', () => do_not_optimize(cycle(true, true)));
	});
}
await run();
