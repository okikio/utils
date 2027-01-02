import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
/** Join a local request receipt before releasing its correlation; transport startup belongs to root host workflows. */
import { settle } from './protocol.ts';
import * as context from '@okikio/context';

async function cycle(count: number, owned: boolean, fail = false): Promise<number> {
	let released = 0;
	for (let index = 0; index < count; index++) {
		const ctx = context.create({ id: 'receipt', clock: new context.TestClock() });
		if (owned) {
			await settle(ctx, () => {
				if (fail) throw new Error('work');
				return index;
			}, () => {
				released++;
			});
		} else {
			try {
				do_not_optimize(await Promise.resolve(index));
			} finally {
				released++;
				await ctx[Symbol.asyncDispose]();
			}
		}
	}
	return released;
}

const sizes = [1, 32, 256];
group('worker joined local receipts', () => {
	bench('settle result and release ($receipts receipts)', function* (state) {
		const receipts = state.get('receipts');
		yield async () => do_not_optimize(await cycle(receipts, true));
	}).args('receipts', sizes);
	bench('explicit successful finally cleanup: no fault/cancellation encoding ($receipts receipts)', function* (state) {
		const receipts = state.get('receipts');
		yield async () => do_not_optimize(await cycle(receipts, false));
	}).args('receipts', sizes);
	bench('settle unexpected fault and release ($receipts receipts)', function* (state) {
		const receipts = state.get('receipts');
		yield async () => do_not_optimize(await cycle(receipts, true, true));
	}).args('receipts', sizes);
});
await run();
