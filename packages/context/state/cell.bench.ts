/** Measure the lifetime costs that a progress producer pays before and after it has a reader. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { create } from './mod.ts';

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
await run();
