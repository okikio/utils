import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import * as contract from './mod.ts';

const Reading = contract.define(
	'meter.reading',
	1,
	wire.object({
		value: contract.safeInteger(),
		unit: contract.open(['byte', 'second']),
		tags: schema.optional(schema.array(wire.object({ name: schema.string() }))),
	}),
	{
		fixtures: {
			accept: [
				{ name: 'basic', input: { value: 1, unit: 'byte' } },
				{ name: 'tagged', input: { value: 2, unit: 'second', tags: [{ name: 'a' }] } },
			],
			reject: [{ name: 'float', input: { value: 1.5, unit: 'byte' } }],
		},
	},
);
const Policy = contract.define('session.policy', 1, wire.object({ leaseMs: contract.safeInteger({ minimum: 1 }) }));
const options = {
	source: { repository: 'github.com/example/repo', commit: 'aaaaaaa' },
	generator: { name: 'contracts', version: '1.0.0' },
};

describe('@okikio/schema/contract derive', () => {
	it('adds an unknown field to every object that keeps unknown fields, nested ones too', () => {
		const derived = contract.derive(Reading.document());
		const tagged = derived.find((entry) => entry.name === 'tagged / newer field')!;
		expect(tagged.input).toEqual({
			value: 2,
			unit: 'second',
			tags: [{ name: 'a', [contract.FIELD]: contract.FIELD_VALUE }],
			[contract.FIELD]: contract.FIELD_VALUE,
		});
		expect(tagged.output).toEqual(tagged.input);
	});

	it('adds no unknown field to a record, whose extra fields all have one type', () => {
		const Flags = contract.define(
			'flags',
			1,
			wire.object({ flags: schema.record(schema.string(), schema.boolean()) }),
			{
				fixtures: { accept: [{ name: 'one', input: { flags: { hot: true } } }] },
			},
		);
		expect(contract.derive(Flags.document())[0]!.input).toEqual({
			flags: { hot: true },
			[contract.FIELD]: contract.FIELD_VALUE,
		});
	});

	it('replaces each open enum value with an unknown one', () => {
		const derived = contract.derive(Reading.document());
		expect(derived.find((entry) => entry.name === 'basic / newer enum value')!.input).toEqual({
			value: 1,
			unit: contract.ENUM_VALUE,
		});
	});

	it('derives no field case for a contract that reads exact', () => {
		const Exact = contract.define('exact.thing', 1, schema.object({ value: schema.number() }), {
			read: 'exact',
			fixtures: { accept: [{ name: 'one', input: { value: 1 } }] },
		});
		expect(contract.derive(Exact.document())).toEqual([]);
	});

	it('fails the export when a preserve contract has a strict TypeScript reader', () => {
		const Strict = contract.define('strict.thing', 1, schema.object({ value: schema.number() }), {
			fixtures: { accept: [{ name: 'one', input: { value: 1 } }] },
		});
		expect(() => Strict.document()).toThrow(/read preserve needs a reader that keeps unknown fields/);
	});

	it('runs every case and reports each result without throwing', () => {
		const results = contract.run(Reading.document(), schema.object({ value: schema.number() }));
		expect(results.some((result) => !result.passed)).toBe(true);
		expect(contract.run(Reading.document(), Reading.schema).every((result) => result.passed)).toBe(true);
		expect(contract.cases(Reading.document()).accept.length).toBe(6);
	});
});

describe('@okikio/schema/contract bundle', () => {
	it('sorts entries by id and records a digest per document and for the index', async () => {
		const { index, documents } = await contract.bundle([Reading, Policy], options);
		expect(index.format).toBe(contract.FORMAT);
		expect(index.entries.map((entry) => entry.path)).toEqual([
			'meter/meter.reading.json',
			'session/session.policy.json',
		]);
		for (const entry of index.entries) {
			expect(entry.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
			expect(entry.digest).toBe(await contract.documentDigest(documents.get(entry.path)!));
		}
		expect(await contract.verify(index, documents)).toEqual([]);
	});

	it('keeps the same digests for an export from another commit', async () => {
		const first = await contract.bundle([Reading, Policy], options);
		const second = await contract.bundle([Policy, Reading], { ...options, source: { ...options.source, commit: 'b' } });
		expect(second.index.digest).toBe(first.index.digest);
	});

	it('finds a changed, missing or extra file', async () => {
		const { index, documents } = await contract.bundle([Reading, Policy], options);
		const changed = new Map<string, unknown>(documents);
		changed.set('meter/meter.reading.json', { ...documents.get('meter/meter.reading.json')!, version: 2 });
		changed.delete('session/session.policy.json');
		changed.set('extra/extra.json', {});
		expect(await contract.verify(index, changed)).toEqual([
			'meter/meter.reading.json does not match its digest.',
			'session/session.policy.json is missing.',
			'extra/extra.json is not in the index.',
		]);
		expect(await contract.verify({ ...index, digest: 'sha256:00' }, documents)).toEqual([
			'index digest does not match its entries.',
		]);
	});

	it('refuses two versions of one id', async () => {
		const again = contract.define('meter.reading', 2, wire.object({ value: contract.safeInteger() }));
		await expect(contract.bundle([Reading, again], options)).rejects.toThrow(contract.ContractError);
	});

	it('matches a known SHA-256 vector', async () => {
		expect(await contract.digest('abc')).toBe(
			'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
		);
	});
});

describe('@okikio/schema/contract diff', () => {
	const make = (version: number, fields: schema.Shape, read: 'preserve' | 'exact' = 'preserve') =>
		contract.define('thing', version, wire.object(fields), { read }).document();
	const kinds = (before: contract.ContractDocumentType, after: contract.ContractDocumentType) =>
		contract.diff(before, after).changes.map((change) =>
			`${change.kind} ${change.direction}${change.path} ${change.message}`
		);

	it('finds no change between equal documents', () => {
		expect(contract.diff(make(1, { a: schema.string() }), make(1, { a: schema.string() }))).toEqual({
			changes: [],
			compatible: true,
		});
	});

	it('classifies an added optional field as additive and an added required field as breaking', () => {
		const before = make(1, { a: schema.string() });
		expect(kinds(before, make(1, { a: schema.string(), b: schema.optional(schema.string()) }))).toEqual([
			'additive input/properties/b field added',
			'additive output/properties/b field added',
		]);
		const required = contract.diff(before, make(1, { a: schema.string(), b: schema.string() }));
		expect(required.compatible).toBe(false);
		expect(required.changes[0]!.kind).toBe('breaking');
	});

	it('allows a breaking change with a new major version', () => {
		const result = contract.diff(make(1, { a: schema.string() }), make(2, { a: schema.number() }));
		expect(result.changes.every((change) => change.kind === 'breaking')).toBe(true);
		expect(result.compatible).toBe(true);
	});

	it('classifies deprecation, removal of a deprecated field, and open enum changes', () => {
		const before = make(1, { a: schema.string(), b: contract.open(['x', 'y']) });
		const deprecated = make(1, {
			a: wire.deprecated(schema.string(), { since: '2.0.0' }),
			b: contract.open(['x', 'y', 'z']),
		});
		expect(kinds(before, deprecated)).toEqual([
			'deprecating input/properties/a field deprecated',
			'additive input/properties/b open enum values added',
			'deprecating output/properties/a field deprecated',
			'additive output/properties/b open enum values added',
		]);
		const removed = make(1, { b: contract.open(['x']) });
		expect(kinds(deprecated, removed)).toEqual([
			'deprecating input/properties/a field removed',
			'breaking input/properties/b open enum values removed',
			'deprecating output/properties/a field removed',
			'breaking output/properties/b open enum values removed',
		]);
	});

	it('classifies rule, default, read policy and limit changes', () => {
		const before = contract.define('thing', 1, wire.object({ n: schema.defaults(contract.safeInteger(), 1) }), {
			limits: { bytes: 100 },
		}).document();
		const after = contract.define(
			'thing',
			1,
			wire.object({ n: schema.defaults(contract.safeInteger({ minimum: 0 }), 2) }),
			{
				read: 'exact',
				limits: { bytes: 50 },
			},
		).document();
		const changes = kinds(before, after);
		expect(changes).toEqual(expect.arrayContaining([
			'breaking contract read changed to exact',
			'breaking contract limit bytes changed',
			'breaking input/properties/n default changed',
			'breaking input/properties/n x-rule changed',
		]));
		expect(() => contract.diff(before, make(1, {}))).not.toThrow();
		expect(() => contract.diff(before, { ...after, id: 'other' })).toThrow(TypeError);
	});
});
