/** Local Task admission includes child cleanup; progress is observation, never terminal authority. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { DisposableStack } from '@okikio/dispose';
import * as context from '@okikio/context';
import * as state from '@okikio/context/state';
import * as task from '@okikio/task';
import * as groups from '@okikio/task/group';
import * as progress from '@okikio/task/progress';

/** Both paths run sequential children and join each Task's ordinary cleanup before the next. */
async function children(count: number, grouped: boolean): Promise<number> {
	await using ctx = context.create({ id: 'task-benchmark' });
	await using owner = grouped ? groups.create({ ctx, concurrency: 1, maximumWaiting: 0, mode: 'settled' }) : undefined;
	let sum = 0;
	for (let index = 0; index < count; index++) {
		const child = owner ? await owner.start(() => index) : task.start(() => index, { ctx });
		const value = await child.done;
		sum += value;
	}
	if (owner) await owner.close();
	return sum;
}
const counts = [1, 100];
group('task sequential joined children', () => {
	bench('group admission and counters ($children children)', function* (trial) {
		const count = trial.get('children');
		yield async () => do_not_optimize(await children(count, true));
	}).args('children', counts);
	bench('ordinary Task lifecycle reference ($children children)', function* (trial) {
		const count = trial.get('children');
		yield async () => do_not_optimize(await children(count, false));
	}).args('children', counts);
});

// Both reads use the same live source. Dispose subscriptions before the source even if measurement fails.
using projections = new DisposableStack();
const subscriptions = [1, 100, 1_000];
const readers = new Map(subscriptions.map((count) => {
	const source = projections.use(state.create<progress.ProgressType | undefined>({ completed: 0, total: 2 }));
	const selected = projections.use(progress.combine(Array.from({ length: count }, () => source.reader), {
		weights: Array.from({ length: count }, () => 1),
		maximumChildren: count,
	}));
	source.set({ completed: 1, total: 2 });
	return [count, { source, selected }] as const;
}));
group('progress subscriptions sharing one source', () => {
	bench('read weighted snapshot ($count subscriptions)', function* (trial) {
		const { selected } = readers.get(trial.get('count'))!;
		yield () => do_not_optimize(selected.get());
	}).args('count', subscriptions);
	bench('read raw source reference ($count subscriptions)', function* (trial) {
		const { source } = readers.get(trial.get('count'))!;
		yield () => do_not_optimize(source.reader.get());
	}).args('count', subscriptions);
});
await run();
