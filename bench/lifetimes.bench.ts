/**
 * Local pipeline ownership: admission, mapping, byte-to-line consumption and
 * acquired dependency lifetime. Every cycle releases what it owns.
 */
import { bench, do_not_optimize, group } from 'mitata';
import * as capacity from '@okikio/scheduler/capacity';
import * as concurrency from '@okikio/scheduler/concurrency';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import * as streams from '@okikio/streams';
import * as task from '@okikio/task';
import { run } from '#tools/bench/run.ts';

const values = Array.from({ length: 100 }, (_, index) => index);
const bytes = new TextEncoder().encode(values.map((value) => `asset-${value}\n`).join(''));
const Slots = capacity.create({ readers: 4, writers: 2 });
const Store = resource.define<{ read(id: string): string }>()({
	id: 'bench.store',
	description: 'Borrow a process-local asset reader.',
});
const StoreLive = resource.implement(Store, {
	create: () => ({
		read: (id) => `value:${id}`,
		[Symbol.asyncDispose]() {
			return Promise.resolve();
		},
	}),
});
const factories = resource.implementations(StoreLive);

/** Chunk shape is fixed and borrowed; consumers must join readers and source iteration. */
function source(blocks = 1): ReadableStream<Uint8Array> {
	let offset = 0;
	return new ReadableStream({
		pull(controller) {
			if (offset === bytes.length * blocks) {
				controller.close();
				return;
			}
			const local = offset % bytes.length;
			const end = Math.min(local + 31, bytes.length);
			controller.enqueue(bytes.subarray(local, end));
			offset += end - local;
		},
	});
}

/** Cancellation must propagate to every child before its asynchronous cleanup is joined. */
async function cancellation(): Promise<number> {
	await using owner = context.create({ id: 'cancel-benchmark' });
	const children = Array.from({ length: 100 }, (_, index) => context.child(owner, { id: `child-${index}` }));
	let closed = 0;
	for (const child of children) {
		child.defer(async () => {
			await Promise.resolve();
			closed++;
		});
	}
	context.cancel(owner, 'benchmark-cancel');
	for (const child of children) {
		await child[Symbol.asyncDispose]();
	}
	return closed;
}
/** One owner admits a stream import, borrows a resource through Task and joins bounded mapping and cleanup. */
async function pipeline(blocks: number): Promise<number> {
	await using owner = context.create({ id: 'bounded-import' });
	await using collection = resource.create(factories, { ctx: owner, host: {} });
	await using _lease = await capacity.acquire(Slots, { readers: 1, writers: 1 }, owner);
	await using work = task.start(async (ctx) => {
		const store = await ctx.get(Store);
		let count = 0;
		for await (
			const _value of concurrency.mapOrdered({
				items: streams.lines(source(blocks)),
				concurrency: 4,
				async map(line) {
					await ctx.checkpoint();
					return store.read(line);
				},
			})
		) {
			count++;
		}
		return count;
	}, { ctx: owner, resources: collection, allowed: [Store] });
	return await work.done;
}
group('bounded import: capacity, owned resource, Task, stream and ordered mapping', () => {
	bench('$records records, 31-byte chunks, concurrency 4, joined cleanup', function* (state) {
		const blocks = state.get('records') / 100;
		yield async () => do_not_optimize(await pipeline(blocks));
	}).args('records', [100, 102400]);
	bench('cancel 100 related children and join asynchronous cleanup', async () => do_not_optimize(await cancellation()));
});
await run();
