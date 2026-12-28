/** Prepared native keys separate import cost from authenticated continuation encoding and verification. */
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import * as schema from '@okikio/schema';
import * as hmac from '@okikio/hash/hmac';
import { create } from '@okikio/query/cursor';
import { asc } from '@okikio/query';
const signer = await hmac.create('sha256', new Uint8Array(32).fill(11));

const cursors = new Map(
	await Promise.all([1, 4, 8].map(async (count) => {
		const values = Array.from({ length: count }, (_, index) => `key-${index}`);
		const cursor = create({
			contract: 'bench.v1',
			order: values.map((_, index) => asc('key' + index, { tiebreaker: index === count - 1 })),
			semantics: 'binary;nulls-last;unique-final',
			context: 'fixture-tenant',
			values: schema.array(schema.string(), { maxLength: count }),
		}, {
			keys: [{ id: 'k', signer }],
			activeKey: 'k',
			maximumKeys: 1,
			maximumTokenBytes: 16_384,
			expiresIn: 60_000,
			now: () => 0,
		});
		const token = await cursor.encode(values);
		const reference = new TextEncoder().encode(JSON.stringify(values));
		const tag = await signer.sign(reference);
		return [`${count} key values; ${token.length} token bytes`, { cursor, values, token, reference, tag }] as const;
	})),
);
const sizes = [...cursors.keys()];

group('signed cursor', () => {
	bench('validated envelope encode and sign, $size', function* (state) {
		const { cursor, values } = cursors.get(state.get('size'))!;
		yield async () => do_not_optimize(await cursor.encode(values));
	}).args('size', sizes);
	bench('authenticate, bind and validate, $size', function* (state) {
		const { cursor, token } = cursors.get(state.get('size'))!;
		yield async () => do_not_optimize(await cursor.decode(token));
	}).args('size', sizes);
	bench('native sign reference without envelope contract, $size', function* (state) {
		const { reference } = cursors.get(state.get('size'))!;
		yield async () => do_not_optimize(await signer.sign(reference));
	}).args('size', sizes);
	bench('native verify reference without binding/validation, $size', function* (state) {
		const { reference, tag } = cursors.get(state.get('size'))!;
		yield async () => do_not_optimize(await signer.verify(reference, tag));
	}).args('size', sizes);
});

await run();
