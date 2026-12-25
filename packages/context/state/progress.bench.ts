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

// Readers survive registration and measurement. Scope exit also closes them
// if a later fixture fails before run() can start.
using steady = new DisposableStack();
for (const observers of [1, 16, 128]) {
	group(`Context progress: 128 updates to ${observers} attached observers`, () => {
		for (const observable of [false, true]) {
			const fixture = steady.use(progress(observers, observable));
			bench(observable ? 'Observable changes' : 'callback subscription', () => {
				fixture.publish(128);
				do_not_optimize(fixture.read());
			});
		}
	});
}
group('Context lifetime: create, attach 16 observers, publish, dispose', () => {
	for (const observable of [false, true]) {
		bench(observable ? 'Observable lifetime' : 'callback lifetime', () => {
			using fixture = progress(16, observable);
			fixture.publish(1);
			do_not_optimize(fixture.read());
			fixture.close();
		});
	}
});
await run();
