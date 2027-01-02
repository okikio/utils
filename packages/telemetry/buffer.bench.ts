/** Exact encoded admission under a synchronous burst; direct writes have no retained queue or loss policy. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { event } from '@okikio/telemetry';
import { queued, reporter } from '@okikio/telemetry/json';
const sample = event({ name: 'bench.delivery', at: '2026-11-04T00:00:00.000Z', fields: { count: 1 } });

/** Await close so the measured lifetime includes every admitted write and releases all retained lines. */
async function burst(count: number): Promise<number> {
	let writes = 0;
	await using output = queued({
		write: () => {
			writes++;
		},
		maximumRecords: count,
		maximumQueuedBytes: count * 512,
		maximumBytes: 512,
		overflow: 'reject',
	});
	for (let index = 0; index < count; index++) output.report(sample);
	await output.close();
	return writes;
}

async function direct(count: number): Promise<number> {
	let writes = 0;
	const output = reporter({
		write: () => {
			writes++;
		},
		maximumBytes: 512,
	});
	for (let index = 0; index < count; index++) await output.report(sample);
	return writes;
}

const sizes = [1, 1_000, 10_000];
group('JSON delivery, same bounded line projection', () => {
	bench('bounded burst then joined close ($records records)', function* (state) {
		const records = state.get('records');
		yield async () => do_not_optimize(await burst(records));
	}).args('records', sizes);
	bench('direct awaited write reference ($records records)', function* (state) {
		const records = state.get('records');
		yield async () => do_not_optimize(await direct(records));
	}).args('records', sizes);
});
await run();
