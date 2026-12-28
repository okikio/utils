/** Reused generation admission and clean shutdown; native Worker startup is a separate host workload. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as context from '@okikio/context';
import * as supervisor from './supervisor.ts';
import type { WorkerTerminationType } from './thread/types.ts';

await using owner = context.create({ id: 'supervisor-bench', clock: new context.TestClock() });
const terminal = Promise.withResolvers<WorkerTerminationType>();
const generation: supervisor.Generation<number, number> = {
	closed: terminal.promise,
	async request(_ctx, value) {
		return value;
	},
	async stop(reason) {
		terminal.resolve({ status: 'stopped', forced: false, reason });
	},
};
await using lifecycle = supervisor.create(owner, () => generation, {
	maximumRestarts: 0,
	maximumRequests: 1,
	backoff: 0,
});
await lifecycle.ready;

async function requests(count: number, supervised: boolean): Promise<number> {
	let total = 0;
	for (let index = 0; index < count; index++) {
		total += supervised ? await lifecycle.request(owner, 1) : await generation.request(owner, 1);
	}
	return total;
}

const sizes = [1, 1000];
group('supervisor successful calls; no request replay', () => {
	bench('bounded admission and removable loss observation ($calls calls)', function* (state) {
		const calls = state.get('calls');
		yield async () => do_not_optimize(await requests(calls, true));
	}).args('calls', sizes);
	bench('direct ready generation; no supervisor capacity ($calls calls)', function* (state) {
		const calls = state.get('calls');
		yield async () => do_not_optimize(await requests(calls, false));
	}).args('calls', sizes);
});
await run();
