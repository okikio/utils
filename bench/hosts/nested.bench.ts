// @benchmark optional
/** Node-only: eight activity results through nested workflows on one warm physical host. */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { bench, do_not_optimize, group } from 'mitata';
import { run as measure } from '#tools/bench/run.ts';
import * as context from '@okikio/context';
import * as workflow from '@okikio/workflow';
import { compute, Engine } from '#fixtures/nested/contract.ts';
import { open, run, scheduler as createScheduler } from '#fixtures/nested/host.ts';

await using owner = context.create({ id: 'nested-bench' });
await using owners = new AsyncDisposableStack();
/** Share a warm scheduler across the three loads for one host and slot count. */
async function openHost(kind: 'thread' | 'process', concurrency: number) {
	const name = `${kind}:${concurrency}`;
	const provider = owners.use(await open(owner, kind, name, concurrency));
	const scheduler = owners.use(createScheduler());
	owners.use(
		await scheduler.register({
			engine: Engine,
			provider,
			hostId: name,
			compute: compute(name, kind, 8),
			capacity: 8,
		}),
	);
	const location = workflow.placement.on({ id: `${kind}:${name}`, generation: 1 });
	return { scheduler, location };
}

const hosts = new Map<string, Awaited<ReturnType<typeof openHost>>>();
for (const kind of ['thread', 'process'] as const) {
	for (const slots of [1, 4]) hosts.set(`${kind}, concurrency ${slots}`, await openHost(kind, slots));
}
group('four parents / eight activities: nested dispatch + execution + cleanup', () => {
	bench('$host, $load', function* (state) {
		const { scheduler, location } = hosts.get(state.get('host'))!;
		const load: 'io' | 'cpu' | 'mixed' = state.get('load');
		/** Timing includes nested dispatch, bounded host admission, validation and attempt cleanup. */
		yield async () => {
			const inputs = Array.from({ length: 4 }, (_, index) => {
				if (load !== 'mixed') return load;
				return index % 2 ? 'cpu' : 'io';
			});
			do_not_optimize(await Promise.all(inputs.map((input) => run(owner, scheduler, location, input))));
		};
	}).args({ load: ['io', 'cpu', 'mixed'], host: [...hosts.keys()] });
});
await measure();
