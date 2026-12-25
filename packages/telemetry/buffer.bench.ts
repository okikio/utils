/** Exact encoded admission under a synchronous burst; direct writes have no retained queue or loss policy. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { event } from '@okikio/telemetry';
import { queued, reporter } from '@okikio/telemetry/json';
const sample = event({ name: 'bench.delivery', at: '2026-11-04T00:00:00.000Z', fields: { count: 1 } });
for (const count of [1, 1_000, 10_000]) {
	/** Await close so the measured lifetime includes every admitted write and releases all retained lines. */
	const burst = async function (): Promise<number> {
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
	};
	const direct = async function (): Promise<number> {
		let writes = 0;
		const output = reporter({
			write: () => {
				writes++;
			},
			maximumBytes: 512,
		});
		for (let index = 0; index < count; index++) await output.report(sample);
		return writes;
	};
	group(`JSON delivery ${count} records, same bounded line projection`, () => {
		bench('bounded burst then joined close', async () => do_not_optimize(await burst()));
		bench('direct awaited write reference', async () => do_not_optimize(await direct()));
	});
}
await run();
