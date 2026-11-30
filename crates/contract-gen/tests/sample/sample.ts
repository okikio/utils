/**
 * Sample contracts for the generator tests. Run `deno run -A crates/contract-gen/tests/sample/sample.ts` to rewrite
 * `tests/bundle/`, then `cargo run -p okikio-contract-gen -- crates/contract-gen/tests/sample/bundle -` and `rustfmt` to
 * rewrite `tests/sample/generated.rs`. The `generated_sample_is_current` test fails when the two disagree.
 *
 * @module
 */
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import * as contract from '@okikio/schema/contract';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A stored reading: every rule, an open enum with a constant default, nested objects, a record and null. */
export const Reading = contract.define(
	'sample.reading',
	1,
	wire.object({
		value: contract.safeInteger(),
		at: contract.instant(),
		unit: schema.defaults(contract.open(['byte', 'second']), 'byte'),
		amount: schema.optional(contract.decimal()),
		tags: schema.optional(schema.array(wire.object({ name: contract.length({ minimum: 1, maximum: 16 }) }))),
		labels: schema.optional(schema.record(schema.string(), schema.boolean())),
		note: schema.nullable(schema.string()),
		meta: schema.optional(contract.json({ maximumDepth: 4, maximumNodes: 64 })),
	}),
	{
		limits: { bytes: 65_536, depth: 8 },
		fixtures: {
			accept: [
				{
					name: 'basic',
					input: { value: 1, at: '2026-11-30T00:00:00Z', note: null },
					output: { value: 1, at: '2026-11-30T00:00:00Z', unit: 'byte', note: null },
				},
				{
					name: 'full',
					input: {
						value: -9007199254740991,
						at: '2024-02-29T23:59:59.123456789123+14:00',
						unit: 'second',
						amount: '-12.50',
						tags: [{ name: 'a' }, { name: '😀' }],
						labels: { hot: true },
						note: 'kept',
						meta: { nested: [1, 'two', null] },
					},
				},
			],
			reject: [
				{ name: 'bad day', input: { value: 1, at: '2026-02-29T00:00:00Z', note: null } },
				{ name: 'float value', input: { value: 1.5, at: '2026-11-30T00:00:00Z', note: null } },
				{ name: 'unsafe value', input: { value: 9007199254740992, at: '2026-11-30T00:00:00Z', note: null } },
				{
					name: 'long tag',
					input: { value: 1, at: '2026-11-30T00:00:00Z', note: null, tags: [{ name: 'x'.repeat(17) }] },
				},
				{ name: 'null amount', input: { value: 1, at: '2026-11-30T00:00:00Z', note: null, amount: null } },
				{ name: 'missing note', input: { value: 1, at: '2026-11-30T00:00:00Z' } },
				{ name: 'deep meta', input: { value: 1, at: '2026-11-30T00:00:00Z', note: null, meta: [[[[[1]]]]] } },
			],
		},
	},
);

/** A policy read exactly: unknown fields fail, a closed enum, a constant default. */
export const Policy = contract.define(
	'sample.policy',
	1,
	schema.object({
		leaseMs: contract.safeInteger({ minimum: 1 }),
		maximumBorrows: schema.defaults(contract.safeInteger({ minimum: 1 }), 1),
		mode: schema.oneOf(['fast', 'safe']),
	}),
	{
		read: 'exact',
		fixtures: {
			accept: [{
				name: 'defaults',
				input: { leaseMs: 30, mode: 'safe' },
				output: { leaseMs: 30, maximumBorrows: 1, mode: 'safe' },
			}],
			reject: [
				{ name: 'unknown field', input: { leaseMs: 30, mode: 'safe', extra: 1 } },
				{ name: 'zero lease', input: { leaseMs: 0, mode: 'safe' } },
				{ name: 'unknown mode', input: { leaseMs: 30, mode: 'slow' } },
			],
		},
	},
);

if (import.meta.main) {
	const folder = join(dirname(fileURLToPath(import.meta.url)), 'bundle');
	const { index, documents } = await contract.bundle([Reading, Policy], {
		source: { repository: 'github.com/okikio/utils', commit: 'sample' },
		generator: { name: 'crates/contract-gen/tests/sample/sample.ts', version: '1' },
	});
	rmSync(folder, { recursive: true, force: true });
	for (const [path, document] of documents) {
		mkdirSync(dirname(join(folder, path)), { recursive: true });
		writeFileSync(join(folder, path), `${JSON.stringify(document, null, '\t')}\n`);
	}
	writeFileSync(join(folder, 'index.json'), `${JSON.stringify(index, null, '\t')}\n`);
}
