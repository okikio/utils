/** Cost of one fair acquire and release against FIFO admission, with many tenants waiting. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as capacity from './mod.ts';
import * as fair from './fair.ts';

type ReleaseType = { release(): void };

/**
 * One lease is held and `waiting` requests wait behind it. Each step queues one more request, releases the held
 * lease and waits until the next request starts, so the backlog stays the same size.
 */
function loop(waiting: number, acquire: () => Promise<ReleaseType>) {
	const started: ReleaseType[] = [];
	const queue = () => void acquire().then((lease) => started.push(lease));
	for (let index = 0; index <= waiting; index++) queue();
	return async () => {
		while (started.length === 0) await Promise.resolve();
		queue();
		started.shift()!.release();
		while (started.length === 0) await Promise.resolve();
		return started.length;
	};
}

const backlogs = [10, 1000];
async function prepare(waiting: number) {
	const pool = fair.create({ slot: 1 }, { now: () => 0, maximumPending: waiting + 2 });
	const fifo = capacity.create({ slot: 1 }, { maximumPending: waiting + 2 });
	let tenant = 0;
	const fairStep = loop(waiting, () => fair.acquire(pool, { scope: `t${tenant++ % waiting}`, demand: { slot: 1 } }));
	const fifoStep = loop(waiting, () => capacity.acquire(fifo, { slot: 1 }));

	// Rotate the first lease to start timing with the fair pool already backlogged.
	await fairStep();
	return { fairStep, fifoStep };
}
const steps = new Map<number, Awaited<ReturnType<typeof prepare>>>();
for (const waiting of backlogs) steps.set(waiting, await prepare(waiting));

group('admission', () => {
	bench('fair pool: release, start the next, queue one more, $waiting waiting requests', function* (state) {
		const { fairStep } = steps.get(state.get('waiting'))!;
		yield async () => do_not_optimize(await fairStep());
	}).args('waiting', backlogs);
	bench('FIFO capacity: release, start the next, queue one more, $waiting waiting requests', function* (state) {
		const { fifoStep } = steps.get(state.get('waiting'))!;
		yield async () => do_not_optimize(await fifoStep());
	}).args('waiting', backlogs);
});
await run();
