/** Node diagnostic. Run with --expose-gc in a fresh process. @module */
import { memoryUsage } from 'node:process';
import { setImmediate } from 'node:timers/promises';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as stores from '@okikio/storage/state';

/** Weak references keep the probe from owning the objects under observation. */
async function sample() {
	const retained: object[] = [];
	const owners: WeakRef<object>[] = [];
	const methods: WeakRef<object>[] = [];
	const replaced: WeakRef<object>[] = [];
	const storesInUse: WeakRef<object>[] = [];
	const aborted: WeakRef<object>[] = [];
	const upstream: WeakRef<object>[] = [];
	const pending = Promise.withResolvers<void>();
	for (let index = 0; index < 10_000; index++) {
		await using owner = context.create({ id: String(index) });
		owners.push(new WeakRef(owner));
		const data = { page: index };
		replaced.push(new WeakRef(data));
		const view = owner.with({ data, read: context.method(read) });
		methods.push(new WeakRef(view.read));
		retained.push(view.with({ data: { page: 0 } }));
		const controller = new AbortController();
		aborted.push(new WeakRef(controller.signal));
		const wait = context.observe(controller.signal, pending.promise);
		controller.abort(index);
		await wait.catch(ignore);
	}
	for (let index = 0; index < 1000; index++) {
		using pages = context.state.create({ count: index });
		upstream.push(new WeakRef(pages.reader));
		using total = context.state.select(pages.reader, count);
		retained.push(total);
		const store = stores.memory();
		storesInUse.push(new WeakRef(store));
		await using saved = await context.state.open({ store, contract: 'page.v1', value: schema.number(), initial: zero });
		retained.push(saved.reader);
	}
	return { retained, pending, groups: { owners, methods, replaced, storesInUse, aborted, upstream } };
}

function count(page: { count: number }) {
	return page.count;
}
function zero() {
	return 0;
}
function ignore() {}
function read(view: context.Context) {
	return view.id;
}

/** A WeakRef stays live until this JavaScript turn finishes. Yield before requesting each collection. */
async function collect() {
	for (let i = 0; i < 5; i++) {
		await setImmediate();
		globalThis.gc?.();
	}
}

async function report() {
	await collect();
	const start = memoryUsage().heapUsed;
	const { retained, groups, pending } = await sample();
	const peak = memoryUsage().heapUsed;
	for (const phase of ['borrowed', 'released']) {
		await collect();
		const survivors = Object.entries(groups).map(([name, refs]) => [name, refs.filter((ref) => ref.deref()).length]);
		console.log({
			phase,
			retained: retained.length,
			...Object.fromEntries(survivors),
			sampleHeapMiB: (peak - start) / 1048576,
			heapDeltaMiB: (memoryUsage().heapUsed - start) / 1048576,
		});
		retained.length = 0;
		pending.resolve();
	}
}
await report();
