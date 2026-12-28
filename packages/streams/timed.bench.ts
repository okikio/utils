/** Compare timed bookkeeping with the same bounded count-only stream. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { batch } from './mod.ts';

/** Real cancellable host clock; every unused timer is cleared at a batch boundary. */
const clock = {
	sleep(milliseconds: number, signal?: AbortSignal): Promise<void> {
		return new Promise((resolve, reject) => {
			const finish = (): void => {
				signal?.removeEventListener('abort', abort);
				resolve();
			};
			const timer = setTimeout(finish, milliseconds);
			const abort = (): void => {
				clearTimeout(timer);
				signal?.removeEventListener('abort', abort);
				reject(signal?.reason);
			};
			signal?.addEventListener('abort', abort, { once: true });
			if (signal?.aborted) abort();
		});
	},
};

const counts = [64, 1024];
const inputs = new Map(counts.map((count) => [count, Array.from({ length: count }, (_, index) => index)]));
async function consume(source: readonly number[], timed: boolean): Promise<number> {
	let total = 0;
	for await (const values of batch(source, { maximumItems: 32, ...(timed ? { maximumDelay: 1000, clock } : {}) })) {
		total += values.length;
	}
	return total;
}
group('batch immediately available items', () => {
	bench('count and cancellable deadline ($items items)', function* (state) {
		const source = inputs.get(state.get('items'))!;
		yield async () => do_not_optimize(await consume(source, true));
	}).args('items', counts);
	bench('count only; no time guarantee ($items items)', function* (state) {
		const source = inputs.get(state.get('items'))!;
		yield async () => do_not_optimize(await consume(source, false));
	}).args('items', counts);
});
await run();
