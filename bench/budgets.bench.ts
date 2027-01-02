/** Public native Worker requests with identical validation/transfer/cleanup and optional logical admission budgets. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '#tools/bench/run.ts';
import * as context from '@okikio/context';
import * as thread from '@okikio/worker/thread';
import { Protocol } from '#fixtures/budget/protocol.ts';
await using ctx = context.create({ id: 'worker-budget-bench' });
await using owners = new AsyncDisposableStack();
const module = new URL('../tests/fixtures/budget/thread.ts', import.meta.url);
function open(bytes: number) {
	const policy = { maximumMessageBytes: bytes + 4096, maximumInFlightBytes: bytes * 2 + 8192, maximumNodes: 1000 };
	const bounded = owners.use(thread.open(ctx, { module, protocol: Protocol, budget: policy }));
	const baseline = owners.use(thread.open(ctx, { module, protocol: Protocol }));
	/** Identical fresh allocations keep detached-buffer replacement outside the comparison's ownership difference. */
	const call = async function (owner: typeof bounded): Promise<void> {
		const value = new Uint8Array(bytes);
		const buffer = value.buffer;
		const result = await owner.request(ctx, value, { transfer: [buffer] });
		do_not_optimize(result);
	};
	return { bounded, baseline, call };
}

const pairs = new Map([[1024, open(1024)], [1048576, open(1048576)]]);
group('native transferred request', () => {
	bench('$bytes bytes, $transport', function* (state) {
		const { bounded, baseline, call } = pairs.get(state.get('bytes'))!;
		const owner = state.get('transport') === 'logical admission budgets' ? bounded : baseline;
		yield async () => await call(owner);
	}).args({ transport: ['logical admission budgets', 'no byte accounting'], bytes: [...pairs.keys()] });
});
await run();
