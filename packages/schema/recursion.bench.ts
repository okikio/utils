/** Bounded traversal and exact wire conversion include their validation costs. @module */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as schema from './mod.ts';
import * as codec from './codec/mod.ts';
import { ElapsedSchema, InstantSchema } from './time.ts';

interface Branch {
	value: number;
	children: Branch[];
}

const depths = [2, 32];
const branches = new Map(depths.map((depth) => {
	const Tree: schema.Reader<Branch, Branch> = schema.lazy<Branch>(
		() => schema.object({ value: schema.number(), children: schema.array(Tree) }),
		{ maximumDepth: 128, maximumNodes: 1000 },
	);
	let input: Branch = { value: 1, children: [] };
	for (let index = 1; index < depth; index++) input = { value: index, children: [input] };
	const identity = schema.lazy(() => schema.unknown(), { maximumDepth: 128, maximumNodes: 1000 });
	return [depth, { Tree, input, identity }] as const;
}));

group('recursive tree', () => {
	bench('guard and validated fresh tree, depth $depth', function* (state) {
		const { Tree, input } = branches.get(state.get('depth'))!;
		yield () => do_not_optimize(Tree.parse(input));
	}).args('depth', depths);
	bench('guard only; no child validation or copy, depth $depth', function* (state) {
		const { identity, input } = branches.get(state.get('depth'))!;
		yield () => do_not_optimize(identity.parse(input));
	}).args('depth', depths);
});

const timestamp = '1969-12-31T23:59:59.999999999Z';
group('exact Temporal wire validation', () => {
	bench('nanosecond instant decode', async () => do_not_optimize(await codec.decode(InstantSchema, timestamp)));
	bench(
		'fixed duration decode and normalization',
		async () => do_not_optimize(await codec.decode(ElapsedSchema, 'P1D')),
	);
});
await run();
