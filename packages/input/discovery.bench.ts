/** Explicit form comparison and callback-free command discovery, without DOM emulation. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as forms from '@okikio/input/forms';
import * as commands from '@okikio/input/commands';
import * as keys from '@okikio/input/keys';
for (const count of [1, 100, 1000]) {
	const entries = Array.from({ length: count }, (_, index) => [`field-${index % 10}`, String(index)] as const);
	// Saved and newly captured entries are distinct snapshots, even when values agree.
	const saved = entries.map(([name, value]) => [name, value] as const);
	const changed = saved.map(([name, value], index) => [name, index === count - 1 ? 'changed' : value] as const);
	const policy = { maximumEntries: count, order: 'per-field' as const, equal: Object.is };
	const source = Array.from(
		{ length: count },
		(_, index) =>
			commands.define({
				id: `command-${index}`,
				label: `Command ${index}`,
				invoke() {
					throw new Error('Discovery invoked command');
				},
			}),
	);
	const bounds = { maximumItems: count, maximumTextCodeUnits: 128 };
	const metadata = commands.inspect(source, bounds);
	const options = { ...bounds, maximumResults: count, maximumQueryCodeUnits: 32, includeDisabled: false };
	group(`input evidence ${count} entries`, () => {
		bench('equal repeated-field snapshots', () => do_not_optimize(forms.dirty(entries, saved, policy)));
		bench('one changed value at the end', () => do_not_optimize(forms.dirty(changed, saved, policy)));
		bench('metadata without command invocation', () => do_not_optimize(commands.inspect(source, bounds)));
		bench('literal command search', () => do_not_optimize(commands.search(metadata, 'Command', options)));
	});
}
for (const count of [1, 10, 100]) {
	const bindings = Array.from({ length: count }, (_, index) => ({ code: `Key${index}`, run() {} }));
	const bounds = { maximumBindings: count, maximumConflicts: 1, maximumComparisons: count * (count - 1) / 2 };
	group(`shortcut comparison ${count} declarations`, () => {
		bench('complete bounded pair scan', () => do_not_optimize(keys.conflicts(bindings, bounds)));
	});
}
await run();
