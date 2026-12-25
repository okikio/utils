/** Measure native cancellation round trips and joined cleanup, including replacement after a fault. @module */
import { bench, do_not_optimize } from 'mitata';
import * as context from '@okikio/context';
import { run } from '#tools/bench/run.ts';
import { cancel, open } from '../../tests/fixtures/provider/cleanup/host.ts';

await using ctx = context.create({ id: 'cancellation-benchmark' });
await using thread = await open(ctx, 'worker');
await using child = await open(ctx, 'process');
for (const [kind, provider] of [['worker', thread], ['process', child]] as const) {
	// Clean cancellation reuses the host. A transport fault retires it, so fault trials include replacement startup.
	for (const mode of ['bench-cancel', 'bench-dispose']) {
		bench(
			`${kind}: cancellation + ${
				mode === 'bench-dispose' ? 'failed (includes host replacement)' : 'clean'
			} disposal receipt`,
			async () => {
				const result = await cancel(ctx, provider, mode);
				do_not_optimize(result);
			},
		);
	}
}
await run();
