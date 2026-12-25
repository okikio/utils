import { run } from '@okikio/tools/bench/package';
import { bench, do_not_optimize, group } from 'mitata';

import * as context from '@okikio/context';
import * as queue from '@okikio/scheduler/queue';

const ITEMS = 1_000;

/** Create deterministic queue identities so the benchmark measures queue coordination rather than UUID generation. */
function ids(): () => string {
	let next = 0;
	return () => `benchmark-${++next}`;
}

/** Run the full owned queue lifecycle and return its counters. */
async function cycle(): Promise<queue.QueueStats> {
	const clock = new context.TestClock();
	await using ctx = context.create({ id: 'queue-benchmark', clock });
	await using jobs = queue.memory<number, number>({ clock, id: ids() });

	const refs: queue.QueueReference[] = [];
	for (let index = 0; index < ITEMS; index += 1) refs.push(await jobs.add(ctx, index));
	const claims = await jobs.claim(ctx, { limit: ITEMS, owner: 'benchmark' });
	for (const claim of claims) await jobs.complete(ctx, claim, claim.value);
	return await jobs.stats();
}

group('memory queue lifecycle', () => {
	bench('queue.memory: add + claim + complete 1k items', async () => {
		do_not_optimize(await cycle());
	});
});

// This primitive omits claims, expiry, fencing, cancellation and completion storage.
// Keep it outside the lifecycle group so the report cannot imply equivalent work.
group('FIFO primitive cost reference', () => {
	bench('array FIFO primitive: enqueue + dequeue 1k values', () => {
		const values: number[] = [];
		for (let index = 0; index < ITEMS; index += 1) values.push(index);
		while (values.length > 0) do_not_optimize(values.shift());
	});
});

await run();
