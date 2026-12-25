/** Local Task admission includes child cleanup; progress is observation, never terminal authority. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { DisposableStack } from '@okikio/dispose';
import * as context from '@okikio/context';
import * as state from '@okikio/context/state';
import * as task from '@okikio/task';
import * as groups from '@okikio/task/group';
import * as progress from '@okikio/task/progress';

for (const count of [1, 100]) {
	/** Both paths run sequential children and join each Task's ordinary cleanup before the next. */
	const children = async function (grouped: boolean): Promise<number> {
		await using ctx = context.create({ id: 'task-benchmark' });
		await using owner = grouped
			? groups.create({ ctx, concurrency: 1, maximumWaiting: 0, mode: 'settled' })
			: undefined;
		let sum = 0;
		for (let index = 0; index < count; index++) {
			const child = owner ? await owner.start(() => index) : task.start(() => index, { ctx });
			const value = await child.done;
			sum += value;
		}
		if (owner) await owner.close();
		return sum;
	};
	group(`task ${count} sequential joined children`, () => {
		bench('group admission and counters', async () => do_not_optimize(await children(true)));
		bench('ordinary Task lifecycle reference', async () => do_not_optimize(await children(false)));
	});
}
// Registration retains these live readers until measurement ends. Loop-local
// using declarations would dispose them before Mitata enters any callback.
using projections = new DisposableStack();
for (const count of [1, 100, 1_000]) {
	const source = projections.use(state.create<progress.ProgressType | undefined>({ completed: 0, total: 2 }));
	const selected = projections.use(progress.combine(Array.from({ length: count }, () => source.reader), {
		weights: Array.from({ length: count }, () => 1),
		maximumChildren: count,
	}));
	source.set({ completed: 1, total: 2 });
	group(`progress ${count} subscriptions sharing one source`, () => {
		bench('read weighted snapshot', () => do_not_optimize(selected.get()));
		bench('read raw source reference', () => do_not_optimize(source.reader.get()));
	});
}
await run();
