/** Explicit form comparison and callback-free command discovery, without DOM emulation. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as forms from '@okikio/input/forms';
import * as commands from '@okikio/input/commands';
import * as keys from '@okikio/input/keys';

const counts = [1, 100, 1_000];
const fixtures = new Map(counts.map((count) => {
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
	return [count, { entries, saved, changed, policy, source, bounds, metadata, options }] as const;
}));

group('input evidence', () => {
	bench('equal repeated-field snapshots, $count entries', function* (state) {
		const { entries, saved, policy } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(forms.dirty(entries, saved, policy));
	}).args('count', counts);
	bench('one changed value at the end, $count entries', function* (state) {
		const { changed, saved, policy } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(forms.dirty(changed, saved, policy));
	}).args('count', counts);
	bench('metadata without command invocation, $count entries', function* (state) {
		const { source, bounds } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(commands.inspect(source, bounds));
	}).args('count', counts);
	bench('literal command search, $count entries', function* (state) {
		const { metadata, options } = fixtures.get(state.get('count'))!;
		yield () => do_not_optimize(commands.search(metadata, 'Command', options));
	}).args('count', counts);
});

group('shortcut comparison', () => {
	bench('complete bounded pair scan, $count declarations', function* (state) {
		const count: number = state.get('count');
		const bindings = Array.from({ length: count }, (_, index) => ({ code: `Key${index}`, run() {} }));
		const bounds = { maximumBindings: count, maximumConflicts: 1, maximumComparisons: count * (count - 1) / 2 };
		yield () => do_not_optimize(keys.conflicts(bindings, bounds));
	}).args('count', [1, 10, 100]);
});

await run();
