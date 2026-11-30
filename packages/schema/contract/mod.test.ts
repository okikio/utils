import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import * as contract from './mod.ts';
import rules from './fixtures/rules.json' with { type: 'json' };

describe('@okikio/schema/contract rules', () => {
	it('runs every shared rule case, the same cases the Rust runtime runs', () => {
		for (const entry of rules) {
			const rule = entry.rule as contract.RuleType;
			for (const value of entry.accept) {
				expect([rule.name, value, contract.check(rule, value)]).toEqual([rule.name, value, true]);
			}
			for (const value of entry.reject) {
				expect([rule.name, value, contract.check(rule, value)]).toEqual([rule.name, value, false]);
			}
		}
	});

	it('names every rule in the shared cases', () => {
		expect(new Set(rules.map((entry) => entry.rule.name))).toEqual(new Set(contract.names));
	});

	it('reads with the rule readers and keeps the exact input text', () => {
		expect(contract.instant().parse('2026-11-30T12:00:00.1234567891Z')).toBe('2026-11-30T12:00:00.1234567891Z');
		expect(() => contract.instant().parse('2026-02-29T00:00:00Z')).toThrow(schema.SchemaValidationError);
		expect(contract.safeInteger({ minimum: 1 }).parse(3)).toBe(3);
		expect(() => contract.safeInteger({ minimum: 1 }).parse(0)).toThrow(schema.SchemaValidationError);
		expect(contract.decimal().parse('-1.25')).toBe('-1.25');
		expect(contract.decimal({ digits: 4, scale: 2 }).parse('12.34')).toBe('12.34');
		expect(() => contract.decimal({ digits: 4, scale: 2 }).parse('1.234')).toThrow(schema.SchemaValidationError);
		expect(() => contract.decimal({ digits: 2, scale: 3 })).toThrow(RangeError);
		expect(() => contract.decimal({ digits: -1 })).toThrow(RangeError);
		expect(contract.integer().parse('9007199254740993')).toBe('9007199254740993');
		expect(() => contract.integer().parse('1.0')).toThrow(schema.SchemaValidationError);
		expect(contract.length({ maximum: 2 }).parse('😀')).toBe('😀');
		expect(() => contract.length({ maximum: 1 }).parse('😀')).toThrow(schema.SchemaValidationError);
		expect(contract.open(['a', 'b']).parse('c')).toBe('c');
	});

	it('adds rule keywords only to a contract projection', () => {
		expect(schema.jsonSchema(contract.instant())).toEqual({ type: 'string', format: 'date-time' });
		expect(schema.jsonSchema(contract.instant(), 'output', contract.projection)).toEqual({
			type: 'string',
			format: 'date-time',
			'x-rule': { name: 'rfc3339-instant' },
		});
		expect(schema.jsonSchema(contract.open(['a']), 'output', contract.projection)).toEqual({
			type: 'string',
			'x-enum': ['a'],
		});
	});

	it('rejects invalid rule parameters', () => {
		expect(() => contract.safeInteger({ minimum: 0.5 })).toThrow(TypeError);
		expect(() => contract.length({ minimum: -1 })).toThrow(RangeError);
		expect(() => contract.open([] as unknown as ['a'])).toThrow(TypeError);
		expect(() => contract.check({ name: 'nope' } as unknown as contract.RuleType, 1)).toThrow(TypeError);
	});
});

describe('@okikio/schema/contract profiles', () => {
	it('reports each opaque place with its direction and JSON pointer', () => {
		const Thing = schema.object({
			at: schema.defaults(schema.string(), () => 'now'),
			tags: schema.array(schema.refine(schema.string(), (value) => value.length > 0, 'empty')),
			extra: schema.unknown(),
			size: schema.transform(schema.number(), (value) => value * 2),
		});
		const kinds = contract.scan(Thing).issues.map((issue) => `${issue.kind} ${issue.direction}${issue.path}`);
		expect(kinds).toEqual(expect.arrayContaining([
			'closure-default input/properties/at',
			'refine input/properties/tags/items',
			'refine output/properties/tags/items',
			'unknown input/properties/extra',
			'unknown output/properties/extra',
			'transform output/properties/size',
		]));
	});

	it('reports a direction that cannot be projected at all', () => {
		expect(contract.scan(schema.date()).issues).toEqual([
			{ kind: 'unsupported', direction: 'input', path: '' },
			{ kind: 'unsupported', direction: 'output', path: '' },
		]);
	});

	it('carries a constant default into the input direction', () => {
		const Policy = wire.object({ maximumBorrows: schema.defaults(contract.safeInteger({ minimum: 1 }), 1) });
		expect(Policy.parse({})).toEqual({ maximumBorrows: 1 });
		const { directions, issues } = contract.scan(Policy);
		expect(issues).toEqual([]);
		expect((directions.input!.properties as Record<string, Record<string, unknown>>).maximumBorrows!.default).toBe(1);
	});

	it('gives each read a fresh copy of a constant default', () => {
		const List = schema.defaults(schema.array(schema.number()), [1]);
		const first = List.parse(undefined);
		first.push(2);
		expect(List.parse(undefined)).toEqual([1]);
		expect(() => schema.defaults(schema.unknown(), (() => 1) as unknown as never)).not.toThrow();
		expect(() => schema.defaults(schema.unknown(), Symbol() as never)).toThrow(TypeError);
	});

	it('keeps plain projections free of contract keywords', () => {
		expect(schema.jsonSchema(schema.unknown())).toEqual({});
		expect(schema.jsonSchema(schema.json())).toEqual({});
		expect(() => schema.jsonSchema(schema.refine(schema.string(), () => true, 'x'))).toThrow(TypeError);
		expect(schema.inspect(schema.refine(schema.string(), () => true, 'x')).output.supported).toBe(false);
	});
});

describe('@okikio/schema/contract define', () => {
	const Reading = contract.define(
		'meter.reading',
		1,
		wire.object({
			value: contract.safeInteger(),
			at: contract.instant(),
			unit: schema.defaults(contract.open(['byte', 'second']), 'byte'),
		}),
		{
			area: 'capability/meter',
			limits: { bytes: 4096, depth: 8 },
			fixtures: {
				accept: [
					{
						name: 'basic',
						input: { value: 1, at: '2026-11-30T00:00:00Z' },
						output: { value: 1, at: '2026-11-30T00:00:00Z', unit: 'byte' },
					},
					{ name: 'newer unit', input: { value: 1, at: '2026-11-30T00:00:00Z', unit: 'joule' } },
				],
				reject: [{ name: 'bad day', input: { value: 1, at: '2026-02-30T00:00:00Z' } }],
			},
		},
	);

	it('exports a portable document with rules, limits and cases', () => {
		const document = Reading.document();
		expect(document.id).toBe('meter.reading');
		expect(document.area).toBe('capability/meter');
		expect(document.read).toBe('preserve');
		expect(document.write).toBe('exact');
		expect(document.rules).toEqual(['safe-integer', 'rfc3339-instant']);
		expect(document.limits).toEqual({ bytes: 4096, depth: 8 });
		expect(document.fixtures.accept.length).toBe(2);
		expect(document.opaque).toEqual([]);
		expect(contract.canonical(document)).toBe(contract.canonical(JSON.parse(JSON.stringify(document))));
	});

	it('fails the portable export at a closure default, an unnamed refine and unknown()', () => {
		for (
			const field of [
				schema.defaults(schema.string(), () => 'x'),
				schema.refine(schema.string(), () => true, 'x'),
				schema.unknown(),
			]
		) {
			const Bad = contract.define('bad.thing', 1, wire.object({ field }));
			expect(Bad.issues().length).toBeGreaterThan(0);
			expect(() => Bad.document()).toThrow(contract.ContractError);
		}
	});

	it('lists opaque places but exports them for the typescript profile', () => {
		const Local = contract.define('local.thing', 1, wire.object({ field: schema.unknown() }), {
			profile: 'typescript',
		});
		expect(Local.issues()).toEqual([]);
		expect(Local.document().opaque).toEqual([
			{ kind: 'unknown', direction: 'input', path: '/properties/field' },
			{ kind: 'unknown', direction: 'output', path: '/properties/field' },
		]);
	});

	it('fails when a case disagrees with the TypeScript reader', () => {
		const Wrong = contract.define('wrong.case', 1, wire.object({ value: contract.safeInteger() }), {
			fixtures: { accept: [{ name: 'float', input: { value: 1.5 } }] },
		});
		expect(() => Wrong.document()).toThrow(/case float must be accepted/);
		const Loose = contract.define('loose.case', 1, wire.object({ value: contract.safeInteger() }), {
			fixtures: { reject: [{ name: 'fine', input: { value: 1 } }] },
		});
		expect(() => Loose.document()).toThrow(/case fine must be rejected/);
	});

	it('rejects invalid ids, versions, areas, limits and duplicate case names', () => {
		const Value = schema.number();
		expect(() => contract.define('Bad', 1, Value)).toThrow(contract.ContractError);
		expect(() => contract.define('ok', 0, Value)).toThrow(contract.ContractError);
		expect(() => contract.define('ok', 1, Value, { area: 'A/b' })).toThrow(contract.ContractError);
		expect(() => contract.define('ok', 1, Value, { limits: { bytes: 0 } })).toThrow(contract.ContractError);
		expect(() =>
			contract.define('ok', 1, Value, {
				fixtures: { accept: [{ name: 'a', input: 1 }], reject: [{ name: 'a', input: 'x' }] },
			})
		).toThrow(/defined twice/);
	});
});

describe('@okikio/schema/contract canonical', () => {
	it('sorts keys, drops undefined members and writes negative zero as zero', () => {
		expect(contract.canonical({ b: 1, a: [true, null, -0] })).toBe('{"a":[true,null,0],"b":1}');
		expect(() => contract.canonical(Number.NaN)).toThrow(TypeError);
		expect(() => contract.canonical(1n)).toThrow(TypeError);
		expect(() => contract.canonical({ omitted: undefined })).toThrow(TypeError);
		expect(() => contract.canonical(Array(2))).toThrow(TypeError);
		let reads = 0;
		const input = {
			get value() {
				return ++reads;
			},
		};
		expect(() => contract.canonical(input)).toThrow(TypeError);
		expect(reads).toBe(0);
	});
});
