/** Derived-reader costs include acquisition, equality suppression and releasing every owned listener. */
import { bench, do_not_optimize, group } from 'mitata';
import * as state from '@okikio/context/state';
import { type Context, create, extend, method, TestClock } from '@okikio/context';
import { advanceUntilIdle } from '@okikio/context/testing';
import { run } from '@okikio/tools/bench/package';

/** Independent notification count: only changes to the projected count should reach readers. */
function projection(count: number, manual: boolean): number {
	using source = state.create({ count: 0, ignored: 0 });
	let notifications = 0;
	const owned: Disposable[] = [];
	try {
		for (let index = 0; index < count; index++) {
			if (manual) {
				const cell = state.create(source.reader.get().count);
				owned.push(cell, source.reader.subscribe(({ value }) => cell.set(value.count)));
				owned.push(cell.reader.subscribe(() => notifications++));
			} else {
				const selected = state.select(source.reader, (value) => value.count);
				owned.push(selected, selected.subscribe(() => notifications++));
			}
		}
		source.set({ count: 0, ignored: 1 });
		source.set({ count: 1, ignored: 1 });
		return notifications;
	} finally {
		for (const item of owned.reverse()) item[Symbol.dispose]();
	}
}

const readers = [1, 100, 10_000];
group('owned projections', () => {
	bench('select acquire/update/dispose ($count readers)', function* (trial) {
		const count = trial.get('count');
		yield () => do_not_optimize(projection(count, false));
	}).args('count', readers);
	bench('manual reader/cell same equality and lifetime ($count readers)', function* (trial) {
		const count = trial.get('count');
		yield () => do_not_optimize(projection(count, true));
	}).args('count', readers);
});

/** Each sleeper is joined before the benchmark cycle releases the deterministic clock. */
async function timers(count: number): Promise<number> {
	const clock = new TestClock();
	const pending = Array.from({ length: count }, () => clock.sleep(1));
	await advanceUntilIdle(clock, { maximumSteps: 1, maximumMicrotasks: 2 });
	await Promise.all(pending);
	return pending.length;
}

bench('clock advance/join $sleepers', function* (trial) {
	const count = trial.get('sleepers');
	yield async () => do_not_optimize(await timers(count));
}).args('sleepers', [1, 1000]);
// Build fixtures before sampling. Reading a getter or calling a detached method
// should cost one dispatch regardless of how many times the locale changed.
await using request = create({ id: 'reader' });
const source = extend(request, {
	get language() {
		return 'en';
	},
	locale: 'en',
	read: method((ctx: Context & { locale: string }) => ctx.locale),
});
group('extended request', () => {
	bench('replace locale, depth $depth', function* (trial) {
		const depth = trial.get('depth');
		yield () => {
			let current = source;
			for (let i = 0; i < depth; i++) current = extend(current, { locale: 'fr' });
			do_not_optimize(current);
		};
	}).args('depth', [1, 100]);
	bench('read getter and bound operation, depth $depth', function* (trial) {
		let current = source;
		for (let i = 0; i < trial.get('depth'); i++) current = extend(current, { locale: 'fr' });
		const { read } = current;
		yield () => {
			do_not_optimize(current.language);
			do_not_optimize(read());
		};
	}).args('depth', [1, 100]);
});
await run();
