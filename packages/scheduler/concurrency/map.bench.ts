/** Compare public mapping with its existing owner under identical order and acknowledgement rules. */
import { bench, do_not_optimize, group } from 'mitata';
import { map, mapOrdered, mapUnordered } from '@okikio/scheduler/concurrency';
import { run } from '@okikio/tools/bench/package';
for (const count of [1000, 10_000]) {
	const values = Array.from({ length: count }, (_, index) => index);
	for (const concurrency of [1, 8, 64]) {
		for (const ordering of ['input', 'completion'] as const) {
			const transform = async (value: number): Promise<number> => value * 2;
			const candidate = () => map(values, transform, { concurrency, maximumBuffered: concurrency, ordering });
			const baseline = () =>
				ordering === 'input'
					? mapOrdered({ items: values, map: transform, concurrency })
					: mapUnordered({ items: values, map: transform, concurrency, acknowledgeCompletions: true });
			const consume = async function (stream: AsyncIterable<number>): Promise<number> {
				let sum = 0;
				for await (const value of stream) sum += value;
				return sum;
			};
			group(`${ordering} ${count} items, ${concurrency} admitted`, () => {
				bench('public map', async () => do_not_optimize(await consume(candidate())));
				bench('existing owner', async () => do_not_optimize(await consume(baseline())));
			});
		}
	}
}
await run();
