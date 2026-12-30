/** Measure the lifetime costs that a progress producer pays before and after it has a reader. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { create, values } from './mod.ts';

function ignore(): void {}

group('Local state: one cell per task', () => {
	bench('create and close', () => {
		using cell = create(0);
		do_not_optimize(cell);
	});
	bench('create, write, first read and close', () => {
		using cell = create(0);
		cell.set(1);
		do_not_optimize(cell.reader);
		do_not_optimize(cell.reader.get());
	});
	bench('create, observe, write and close', () => {
		using cell = create(0);
		do_not_optimize(cell.reader.subscribe(ignore));
		cell.set(1);
	});
});

// Keep the reader and writer alive so a cheaper constructor cannot hide a slower update.
using counter = create(0);
const reader = counter.reader;
bench('read and replace without subscribers', () => {
	counter.set(reader.get() + 1);
	do_not_optimize(reader.get());
});

// Consume the same initial value and one write. Include subscription setup
// and teardown. The iterator also pays for two asynchronous next() calls.
using source = create(0);
const updates = values(source.reader);
group('Read the current value and one update', () => {
	bench('Observable callback', () => {
		using _subscription = updates.subscribe(do_not_optimize);
		source.set(source.reader.get() + 1);
	});
	bench('async iterator', async () => {
		const iterator = updates[Symbol.asyncIterator]();
		do_not_optimize((await iterator.next()).value);
		source.set(source.reader.get() + 1);
		do_not_optimize((await iterator.next()).value);
		await iterator.return?.();
	});
});
await run();
