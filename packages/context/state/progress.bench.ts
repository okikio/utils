/** Compare callback and Observable delivery, including separate attach/dispose cycles. */
import * as state from './mod.ts';
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { DisposableStack } from '@okikio/dispose';
/** One cell, its observers and the number of deliveries. */
function progress(observers: number, observable: boolean) {
	const cell = state.create(0);
	let delivered = 0;
	const receive = (): void => {
		delivered++;
	};
	for (let index = 0; index < observers; index++) {
		if (observable) cell.reader.changes.subscribe(receive);
		else cell.reader.subscribe(receive);
	}
	let revision = 0;
	/** Closing the source completes and releases both callback and Observable subscriptions. */
	const close = (): void => cell[Symbol.dispose]();
	return {
		publish(count: number): void {
			for (let index = 0; index < count; index++) cell.set(++revision);
		},
		read: () => delivered,
		close,
		[Symbol.dispose]: close,
	};
}

// Keep each source alive during repeated updates. The stack also closes it if a trial throws.
using steady = new DisposableStack();
const counts = [1, 16, 128];
group('Context progress: 128 updates to attached observers', () => {
	bench('callback subscription ($observers observers)', function* (trial) {
		const fixture = steady.use(progress(trial.get('observers'), false));
		yield () => {
			fixture.publish(128);
			do_not_optimize(fixture.read());
		};
	}).args('observers', counts);
	bench('Observable changes ($observers observers)', function* (trial) {
		const fixture = steady.use(progress(trial.get('observers'), true));
		yield () => {
			fixture.publish(128);
			do_not_optimize(fixture.read());
		};
	}).args('observers', counts);
});
group('Context lifetime: create, attach 16 observers, publish, dispose', () => {
	bench('callback lifetime', () => {
		using fixture = progress(16, false);
		fixture.publish(1);
		do_not_optimize(fixture.read());
		fixture.close();
	});
	bench('Observable lifetime', () => {
		using fixture = progress(16, true);
		fixture.publish(1);
		do_not_optimize(fixture.read());
		fixture.close();
	});
});
await run();
