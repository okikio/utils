/** Local worker lifecycle workloads shared by tests and measurements. @module */
import type * as context from '@okikio/context';
import * as local from '@okikio/worker/local';
import * as tree from '@okikio/worker/supervisor/tree';

const echo = (_ctx: context.Owned, input: number) => input;

/** Manually own the same local workers without restart tracking. */
export async function direct(ctx: context.Owned, count: number) {
	const children = Array.from({ length: count }, () => local.start(ctx, echo));
	for (const child of children.toReversed()) await child.stop();
	return children.length;
}

/** Own the same children through the public tree API. */
export async function supervised(ctx: context.Owned, count: number) {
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
export async function recover(ctx: context.Owned, count: number, strategy: tree.Strategy) {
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
