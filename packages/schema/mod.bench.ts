/** Measure explicit decode and encode separately; both paths pay their own validation. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
const NumberCodec = codec.define({
	decode: schema.transform(schema.string(), Number),
	encode: schema.transform(schema.number(), String),
});

const lengths = [2, 16];
const tuples = new Map(lengths.map((count) => {
	const Definition = codec.tuple(Array.from({ length: count }, () => NumberCodec));
	const wire = Array.from({ length: count }, (_, index) => String(index));
	const values = wire.map(Number);
	return [count, { Definition, wire, values }] as const;
}));

group('codec tuple', () => {
	bench('tuple decode, length $length', function* (state) {
		const { Definition, wire } = tuples.get(state.get('length'))!;
		yield async () => {
			do_not_optimize(await codec.decode(Definition, wire));
		};
	}).args('length', lengths);
	bench('tuple encode, length $length', function* (state) {
		const { Definition, values } = tuples.get(state.get('length'))!;
		yield async () => {
			do_not_optimize(await codec.encode(Definition, values));
		};
	}).args('length', lengths);
	bench('manual sequential validated decode, length $length', function* (state) {
		const { wire } = tuples.get(state.get('length'))!;
		yield async () => {
			const output = [];
			for (const value of wire) output.push(await codec.decode(NumberCodec, value));
			do_not_optimize(Object.freeze(output));
		};
	}).args('length', lengths);
});

const counts = [100, 10_000];
const arrays = new Map(counts.map((count) => {
	const InvalidSchema = schema.array(schema.object({ value: schema.number() }));
	const invalid = Array.from({ length: count }, () => ({ value: 'bad' }));
	return [count, { InvalidSchema, invalid }] as const;
}));

group('native invalid array', () => {
	bench('bounded native evidence, two issues, $count items', function* (state) {
		const { InvalidSchema, invalid } = arrays.get(state.get('count'))!;
		yield async () =>
			do_not_optimize(await schema.validate(InvalidSchema, invalid, { maximumIssues: 2, maximumPathLength: 1 }));
	}).args('count', counts);
	bench('complete native evidence, $count items', function* (state) {
		const { InvalidSchema, invalid } = arrays.get(state.get('count'))!;
		yield async () => do_not_optimize(await schema.validate(InvalidSchema, invalid));
	}).args('count', counts);
});

await run();
