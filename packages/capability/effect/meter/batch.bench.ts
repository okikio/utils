/** Bounded preflight and accepted-prefix bookkeeping versus individual validated delivery. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as context from '@okikio/context';
import * as effects from '../mod.ts';
import * as meter from './mod.ts';

await using owner = context.create({ id: 'meter-batch', clock: new context.TestClock() });
const Count = meter.define({ id: 'count' });
const ctx = effects.scope(owner, {
	effects: [meter.effect(Count)],
	emitter: {
		async emit() {
		},
	},
});

const counts = [1, 64, 1024];
const fixtures = new Map(counts.map((count) => {
	const readings = Array.from({ length: count }, (_, value) => ({ key: String(value), value }));
	const options = { maximumItems: count, maximumBytes: count * 256 };
	return [count, { readings, options }] as const;
}));

group('meter: sequential accepting sink', () => {
	bench('bounded encoded preflight and delivery, $count readings', function* (state) {
		const { readings, options } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await meter.recordBatch(ctx, Count, readings, options));
	}).args('count', counts);
	bench('individual records; no whole-batch preflight, $count readings', function* (state) {
		const { readings } = fixtures.get(state.get('count'))!;
		yield async () => {
			for (const reading of readings) {
				do_not_optimize(await meter.record(ctx, Count, reading.value, { key: reading.key }));
			}
		};
	}).args('count', counts);
});

await run();
