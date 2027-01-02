/** Measure native cancellation round trips and joined cleanup, including replacement after a fault. @module */
import { bench, do_not_optimize } from 'mitata';
import * as context from '@okikio/context';
import { run } from '#tools/bench/run.ts';
import { cancel, open } from '../../tests/fixtures/provider/cleanup/host.ts';

await using ctx = context.create({ id: 'cancellation-benchmark' });
await using thread = await open(ctx, 'worker');
await using child = await open(ctx, 'process');
// Reuse each host after clean cancellation. A transport fault includes the cost of replacing it.
const providers = { worker: thread, process: child };
const modes = { clean: 'bench-cancel', 'failed (includes host replacement)': 'bench-dispose' } as const;
bench('$kind: cancellation + $outcome disposal receipt', function* (state) {
	const provider = providers[state.get('kind') as keyof typeof providers];
	const mode = modes[state.get('outcome') as keyof typeof modes];
	yield async () => do_not_optimize(await cancel(ctx, provider, mode));
}).args({ outcome: Object.keys(modes), kind: Object.keys(providers) });
await run();
