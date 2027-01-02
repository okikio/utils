/** Bounded metadata pages and idempotent redrive; retained payloads are excluded from reports. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as context from '@okikio/context';
import * as queue from '@okikio/scheduler/queue';
await using ctx = context.create({ id: 'queue-inspection-bench' });
await using owners = new AsyncDisposableStack();

const counts = [1000, 10000];
const sizes = [20, 100];
const dimensions = { size: sizes, count: counts };

/** Get each continuation from the same populated queue, before the redrive changes it. */
async function prepare(count: number) {
	const jobs = owners.use(queue.memory<number, number>({
		capacity: count,
		retention: { limit: count, duration: { hours: 1 } },
	}));
	let source!: queue.QueueReference;
	for (let index = 0; index < count; index++) {
		source = await jobs.add(ctx, index);
		if (index % 2 === 0) await jobs.cancel(ctx, source);
	}
	await jobs.cancel(ctx, source);

	async function firstPage(size: number) {
		const options = { state: 'cancelled' as const, limit: size, maximumScanned: size * 2 };
		const page = await jobs.inspect(options);
		return { options, cursor: page.cursor! };
	}
	const pages = new Map<number, Awaited<ReturnType<typeof firstPage>>>();
	for (const size of sizes) pages.set(size, await firstPage(size));
	return { jobs, pages, source };
}
const fixtures = new Map<number, Awaited<ReturnType<typeof prepare>>>();
for (const count of counts) fixtures.set(count, await prepare(count));

group('memory queue', () => {
	bench('first bounded filtered page, $count mixed items, page $size', function* (state) {
		const { jobs, pages } = fixtures.get(state.get('count'))!;
		const { options } = pages.get(state.get('size'))!;
		yield async () => do_not_optimize(await jobs.inspect(options));
	}).args(dimensions);
	bench('continued bounded filtered page, $count mixed items, page $size', function* (state) {
		const { jobs, pages } = fixtures.get(state.get('count'))!;
		const { options, cursor } = pages.get(state.get('size'))!;
		yield async () => do_not_optimize(await jobs.inspect({ ...options, cursor }));
	}).args(dimensions);
});
group('memory redrive', () => {
	bench('existing-key deduplication, $count retained items', function* (state) {
		const { jobs, source } = fixtures.get(state.get('count'))!;
		yield async () => do_not_optimize(await jobs.redrive(ctx, source, { key: 'copy' }));
	}).args('count', counts);
});
await run();
