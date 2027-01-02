/** Measure count-bounded high-cardinality history separately from diagnostic projection. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as telemetry from '@okikio/telemetry';

const destination: telemetry.Reporter = telemetry.noop;

function prepare(count: number) {
	/** Generate fixed unique keys outside timing; emission and snapshot cost is a separate workload. */
	const events = Array.from(
		{ length: count },
		(_, index) => telemetry.event({ name: 'bench.event', fields: { request_id: String(index) } }),
	);
	/** Include history creation and disposal for each admitted burst. */
	const retain = async function (): Promise<ReturnType<telemetry.BufferedReporter['stats']>> {
		const history = telemetry.buffer(telemetry.noop, { maximumKeys: 64, maximumRecords: 256, capacity: 8 });
		for (const event of events) await history.report(event);
		const stats = history.stats();
		history.discard();
		return stats;
	};

	return { events, retain };
}
const counts = [1, 1_000, 10_000];
const inputs = new Map(counts.map((count) => [count, prepare(count)]));
group('telemetry: 64 retained keys', () => {
	bench('bounded history admission and discard ($count unique keys)', function* (state) {
		const { retain } = inputs.get(state.get('count'))!;
		yield async () => do_not_optimize(await retain());
	}).args('count', counts);
	// Direct delivery establishes the cost of having no failure history. It has weaker retention semantics.
	bench('direct noop delivery cost reference ($count unique keys)', function* (state) {
		const { events } = inputs.get(state.get('count'))!;
		yield async () => {
			for (const event of events) await destination.report(event);
			do_not_optimize(events.length);
		};
	}).args('count', counts);
});

const fields = { request_id: 'request', values: Array.from({ length: 100 }, (_, index) => ({ index, text: 'value' })) };
group('telemetry expanded immutable field projection: 100 records', () => {
	bench('event with bounded JSON copy', () => {
		do_not_optimize(telemetry.event({ name: 'bench.project', fields }));
	});
});
await run();
