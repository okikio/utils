/** Cost of one fair pick and settle as the number of scopes and their depth grow. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as fair from './mod.ts';

const workloads = new Map([
	['10 flat scopes', Array.from({ length: 10 }, (_, index) => `t${index}`)],
	['1,000 flat scopes', Array.from({ length: 1000 }, (_, index) => `t${index}`)],
	['1,000 scopes, depth 3', Array.from({ length: 1000 }, (_, index) => `o${index % 10}/d${index % 100}/t${index}`)],
]);
group('fair pick', () => {
	bench('take, settle and requeue one item, $workload', function* (state) {
		const scopes = workloads.get(state.get('workload'))!;
		const scheduler = fair.create<number>({ capacity: { slot: 64 }, now: () => 0 });
		let id = 0;
		for (const scope of scopes) scheduler.add({ id: String(id++), scope, value: 0 });
		/** Take one item, settle it and queue a replacement, so every scope stays backlogged. */
		const step = () => {
			const [lease] = scheduler.take({}, 1);
			scheduler.settle(lease!, 1);
			scheduler.add({ id: String(id++), scope: lease!.item.scope, value: 0 });
			return lease;
		};

		yield () => do_not_optimize(step());
	}).args('workload', [...workloads.keys()]);
});
await run();
