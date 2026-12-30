/** Measure registration and wake-up costs without sleeping on a host timer. @module */
import { bench } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as context from './mod.ts';

const clock = new context.TestClock();
await using request = context.create({ id: 'waiting', clock });
const tick = { milliseconds: 1 };
const zero = { milliseconds: 0 };

function release(): void {}
function ready(resume: () => void): () => void {
	resume();
	return release;
}
function queued(resume: () => void): () => void {
	queueMicrotask(resume);
	return release;
}

bench('waitForCallback: resume without a signal', async () => await context.waitForCallback(ready));
bench(
	'waitForCallback: register, resume immediately and detach',
	async () => await context.waitForCallback(request, ready),
);
bench(
	'waitForCallback: register, resume in a microtask and detach',
	async () => await context.waitForCallback(request, queued),
);
bench('sleep: yield on the test clock', async () => await context.sleep(request, zero));
bench('sleep: register, advance the test clock and wake', async () => {
	const done = context.sleep(request, tick);
	clock.advance(tick);
	await done;
});
await run();
