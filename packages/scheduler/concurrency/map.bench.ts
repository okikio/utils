/** Compare public mapping with its existing owner under identical order and acknowledgement rules. */
import { bench, do_not_optimize, group } from 'mitata';
import { map, mapOrdered, mapUnordered } from '@okikio/scheduler/concurrency';
import { run } from '@okikio/tools/bench/package';

// Mitata reserves “concurrency” for parallel samples. Admission belongs to the map itself.
const dimensions = { ordering: ['input', 'completion'], admitted: [1, 8, 64], count: [1000, 10_000] };
const inputs = new Map(
	dimensions.count.map((count) => [count, Array.from({ length: count }, (_, index) => index)] as const),
);
const transform = async (value: number): Promise<number> => value * 2;

/** Drain every mapped value so both owners pay for completion and acknowledgement. */
async function consume(stream: AsyncIterable<number>): Promise<number> {
	let sum = 0;
	for await (const value of stream) sum += value;
	return sum;
}
group('concurrent mapping', () => {
	bench('public map, $ordering $count items, $admitted admitted', function* (state) {
		const values = inputs.get(state.get('count'))!;
		const concurrency = state.get('admitted');
		const ordering = state.get('ordering');
		const candidate = () => map(values, transform, { concurrency, maximumBuffered: concurrency, ordering });
		yield async () => do_not_optimize(await consume(candidate()));
	}).args(dimensions);
	bench('existing owner, $ordering $count items, $admitted admitted', function* (state) {
		const values = inputs.get(state.get('count'))!;
		const concurrency = state.get('admitted');
		const ordering = state.get('ordering');
		const baseline = () =>
			ordering === 'input'
				? mapOrdered({ items: values, map: transform, concurrency })
				: mapUnordered({ items: values, map: transform, concurrency, acknowledgeCompletions: true });
		yield async () => do_not_optimize(await consume(baseline()));
	}).args(dimensions);
});
await run();
