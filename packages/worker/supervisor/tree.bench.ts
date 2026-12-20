/** Measure lifecycle overhead in one event loop, with no native hosts or application I/O. @module */
import { deepEqual, equal } from 'node:assert/strict';
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as context from '@okikio/context';
import * as local from '@okikio/worker/local';
import * as tree from '@okikio/worker/supervisor/tree';

await using ctx = context.create({ id: 'tree-bench' });
const echo = (_ctx: context.Owned, input: number) => input;

/** Manually own the same local workers without restart tracking. */
async function direct(count: number) {
	const children = Array.from({ length: count }, () => local.start(ctx, echo));
	for (const child of children.toReversed()) await child.stop();
	return children.length;
}

/** Own the same children through the public tree API. */
async function supervised(count: number) {
	let started = 0;
	await using branch = tree.create(
		ctx,
		Array.from({ length: count }, (_, index) => ({
			id: String(index),
			start() {
				started++;
				return local.start(ctx, echo);
			},
		})),
	);
	await branch.ready;
	await branch.stop();
	return started;
}

/** Trigger one real local handler exception and wait for the branch recovery. */
async function recover(count: number, strategy: tree.Strategy) {
	let source!: local.Worker<number, number>;
	let started = 0;
	const receive = (_ctx: context.Owned, input: number) => {
		if (input < 0) throw new Error('fixture failure');
		return input;
	};
	await using branch = tree.create(
		ctx,
		Array.from({ length: count }, (_, index) => ({
			id: String(index),
			start() {
				started++;
				const worker = local.start(ctx, receive);
				if (index === 0) source = worker;
				return worker;
			},
		})),
		{ strategy },
	);
	await branch.ready;
	const ready = Promise.withResolvers<void>();
	using _subscription = branch.events.subscribe((phase) => {
		if (phase === 'ready') ready.resolve();
	});
	await source.request(ctx, -1).catch(() => {});
	await ready.promise;
	return { started, reply: await source.request(ctx, 42) };
}

for (const count of [1, 16, 64]) {
	equal(await direct(count), count);
	equal(await supervised(count), count);
	deepEqual(await recover(count, 'one_for_one'), { started: count + 1, reply: 42 });
	deepEqual(await recover(count, 'one_for_all'), { started: count * 2, reply: 42 });
	group(`start and join ${count} local workers`, () => {
		bench('manual owner', async () => do_not_optimize(await direct(count)));
		bench('tree owner', async () => do_not_optimize(await supervised(count)));
	});
	group(`start, recover and join ${count} local workers`, () => {
		bench('replace one child', async () => do_not_optimize(await recover(count, 'one_for_one')));
		bench('replace the branch', async () => do_not_optimize(await recover(count, 'one_for_all')));
	});
}
await run();
