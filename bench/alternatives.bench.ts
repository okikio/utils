/** Compare shared successful outputs, with ownership and same-engine limitations retained in each fixture. @module */
import '@okikio/duration/polyfill';
import '@okikio/dispose/polyfill';
import { bench, do_not_optimize, group } from 'mitata';
import { alternatives } from '#fixtures/alternatives.ts';
import { run } from '#tools/bench/run.ts';

const workloads = new Map(alternatives.map((candidate) => [`${candidate.id}: ${candidate.scope}`, candidate]));
group('shared operation', () => {
	bench('$implementation: $workload', function* (state) {
		const candidate = workloads.get(state.get('workload'))!;
		if (state.get('implementation') === 'Utils') {
			yield async () => do_not_optimize(await candidate.utils());
		} else {
			yield async () => do_not_optimize(await candidate.alternative());
		}
	}).args({ implementation: ['Utils', 'Established alternative'], workload: [...workloads.keys()] }).gc('once');
});
await run();
