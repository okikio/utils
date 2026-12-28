/** Placement snapshot diagnostics share dispatch eligibility; no capacity is reserved by inspection. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as engine from '@okikio/activity/engine';
const target = engine.define({ id: 'placement.target' });
const activity = { id: 'placement.work', version: '1', placement: engine.require(target) };

const counts = [10, 100, 1000];
const fixtures = new Map(counts.map((count) => {
	const hosts = Array.from(
		{ length: count },
		(_, index) => ({
			id: `registration.${index}`,
			hostId: `host.${index}`,
			engineId: target.id,
			capacity: 1,
			active: index === count - 1 ? 0 : 1,
			activities: [{ id: activity.id, version: activity.version }],
		}),
	);
	const options = { maximumHosts: count, now: 0 };
	return [count, { hosts, options }] as const;
}));

group('placement', () => {
	bench('bounded report, $count hosts', function* (state) {
		const { hosts, options } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(engine.inspect(activity, hosts, options));
	}).args('count', counts);
	bench('selection only same constraints, $count hosts', function* (state) {
		const { hosts } = fixtures.get(state.get('count'))!;
		yield () =>
			do_not_optimize(
				hosts.find((host) =>
					host.active < host.capacity &&
					host.activities.some((entry) => entry.id === activity.id && entry.version === activity.version)
				),
			);
	}).args('count', counts);
});

await run();
