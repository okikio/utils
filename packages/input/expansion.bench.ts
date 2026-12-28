/** Pure transforms and injected host costs; this does not measure native DOM rendering or permission dialogs. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { clipboard, files, gamepad, pointer, text } from './mod.ts';

const wheel = { deltaX: 1, deltaY: 2, deltaZ: 0, deltaMode: 1 };
const pixels = { unit: 'pixels' as const, lineHeight: 20, pageWidth: 800, pageHeight: 600 };
group('explicit line wheel conversion', () => {
	bench('validated detached wheel', () => do_not_optimize(pointer.wheel(wheel, pixels)));
	bench('trusted arithmetic alone', () => do_not_optimize(wheel.deltaY * pixels.lineHeight));
});

const counts = [64, 1024];
const samples = new Map(counts.map((count) => {
	const positions = Array.from({ length: count }, (_, at) => ({ x: at * 2, y: at, at }));
	const entries = Array.from({ length: count }, (_, index) => ({ name: String(index), kind: 'file' as const }));
	const adapter = {
		children: () => [],
		async file(entry: files.EntryType) {
			return { name: entry.name, type: '', size: 1 };
		},
	};
	const walk = async function (): Promise<number> {
		let total = 0;
		for await (
			const value of files.walk(entries, adapter, {
				maximumDepth: 0,
				maximumEntries: count,
				maximumFiles: count,
				maximumBytes: count,
			})
		) {
			total += value.file.size;
		}
		return total;
	};
	return [count, { count, positions, entries, adapter, walk }] as const;
}));

group('pointer and file metadata', () => {
	bench('bounded velocity scan, $count values', function* (state) {
		const { count, positions } = samples.get(state.get('count'))!;
		yield () => do_not_optimize(pointer.velocity(positions, { maximumSamples: count }));
	}).args('count', counts);
	bench('trusted velocity endpoint arithmetic, $count values', function* (state) {
		const { count, positions } = samples.get(state.get('count'))!;
		yield () => do_not_optimize((positions[count - 1]!.x - positions[0]!.x) / (count - 1));
	}).args('count', counts);
	bench('lazy bounded directory metadata, $count values', function* (state) {
		const { walk } = samples.get(state.get('count'))!;
		yield async () => do_not_optimize(await walk());
	}).args('count', counts);
	bench('direct file metadata calls; no traversal policy, $count values', function* (state) {
		const { entries, adapter } = samples.get(state.get('count'))!;
		yield async () => {
			for (const entry of entries) do_not_optimize(await adapter.file(entry));
		};
	}).args('count', counts);
});

const lengths = [1024, 1024 * 1024];
const targets = new Map(lengths.map((length) => {
	const original = 'a'.repeat(length);
	const target = {
		value: original,
		setRangeText(replacement: string, start: number, end: number) {
			this.value = this.value.slice(0, start) + replacement + this.value.slice(end);
		},
	};
	const options = { composing: false, selection: 'end' as const, maximumLength: length };
	return [length, { original, target, options }] as const;
}));

group('structural text capability, no DOM', () => {
	bench('bounded native-capability edit policy, $length code units', function* (state) {
		const { original, target, options } = targets.get(state.get('length'))!;
		yield () => {
			target.value = original;
			do_not_optimize(text.edit(target, { start: 0, end: 1 }, 'b', options));
		};
	}).args('length', lengths);
	bench('direct capability mutation; no bounds, $length code units', function* (state) {
		const { original, target } = targets.get(state.get('length'))!;
		yield () => {
			target.value = original;
			target.setRangeText('b', 0, 1);
			do_not_optimize(target.value);
		};
	}).args('length', lengths);
});

const item = {
	types: ['text/plain', 'text/html'],
	async getType() {
		throw new Error('Selection must not read blobs.');
	},
};
const selection = { preferredTypes: ['text/html', 'text/plain'], maximumItems: 64, maximumTypes: 2 };
const items = Array.from({ length: 64 }, () => item);
const snapshot: gamepad.Snapshot = { id: 'bench', index: 0, mapping: '', axes: [0.5], buttons: [] };
const profile = [{ minimum: -1, center: 0, maximum: 1, deadzone: 0.1 }];
const bindings: gamepad.MappingType[] = [{ name: 'move', kind: 'axis', index: 0 }];
const mapping = { maximumBindings: 1, missing: 'reject' as const };
group('clipboard preference and gamepad transforms', () => {
	bench('bounded MIME selection 64 items; zero blob reads', () => do_not_optimize(clipboard.select(items, selection)));
	bench(
		'trusted first preference scan; no bounds or detached entries',
		() => do_not_optimize(items.map((value) => selection.preferredTypes.find((type) => value.types.includes(type)))),
	);
	bench(
		'calibrate and map one axis',
		() => do_not_optimize(gamepad.map(gamepad.calibrate(snapshot, profile, { maximumControls: 1 }), bindings, mapping)),
	);
	bench('map prepared axis without calibration', () => do_not_optimize(gamepad.map(snapshot, bindings, mapping)));
});
await run();
