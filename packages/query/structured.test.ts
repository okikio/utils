import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as query from './mod.ts';
import * as postgres from './postgres.ts';

/** Schema admission is separate from the portable data codec's finite bounds. */
const Data = schema.define((value) => value);

describe('structured query operands', () => {
	it('preserves one array operand separately from a list of candidate arrays', async () => {
		const definition = query.define({
			fields: { values: query.field(schema.array(schema.string())) },
			filters: { values: [query.eq, query.in] },
			pagination: query.offset(),
		});
		const equal = await definition.create({ filter: definition.condition('values', 'eq', ['a', 'b']) });
		expect(query.conjunction(equal.filter)?.[0]?.value).toEqual(['a', 'b']);
		expect(await definition.parse(definition.encode(equal))).toEqual(equal);
		expect(definition.encode(equal).get('filter[values]')?.startsWith('~json:')).toBe(true);
		const included = await definition.create({ filter: definition.condition('values', 'in', [['a', 'b'], ['c']]) });
		expect(await definition.parse(definition.encode(included))).toEqual(included);
	});

	it('round trips nested objects, reserved tag-shaped keys, bigint, Dates and negative zero', async () => {
		const definition = query.define({
			fields: { value: query.field(Data) },
			filters: { value: [query.eq] },
			pagination: query.offset(),
		});
		const value = {
			tags: { $date: 'literal', $object: [['x', 1]] },
			values: [[false, null, -0, 12n]],
			at: new Date('2026-12-11T00:00:00.000Z'),
		};
		const checked = await definition.create({ filter: definition.condition('value', 'eq', value) });
		const restored = await definition.parse(definition.encode(checked));
		expect(restored).toEqual(checked);
		const operand = query.conjunction(restored.filter)?.[0]?.value as typeof value;
		expect(Object.is(operand.values[0]?.[2], -0)).toBe(true);
		expect(typeof operand.values[0]?.[3]).toBe('bigint');
		expect(operand.at instanceof Date).toBe(true);
	});

	it('uses stable typed keys independent of object insertion order', () => {
		expect(query.valueKey({ b: [2n], a: 'x' })).toBe(query.valueKey({ a: 'x', b: [2n] }));
		expect(query.valueKey([1, 2])).not.toBe(query.valueKey([2, 1]));
		expect(
			new Set([query.valueKey(1), query.valueKey(1n), query.valueKey('1'), query.valueKey(-0), query.valueKey(0)]).size,
		).toBe(5);
		const own = JSON.parse('{"__proto__":{"safe":true}}');
		expect(Object.hasOwn(query.copyValue(own), '__proto__')).toBe(true);
		expect(Object.getPrototypeOf(query.copyValue(own))).toBe(Object.prototype);
	});

	it('copies data without getters, custom JSON methods, sparse arrays or cycles', async () => {
		let calls = 0;
		const value = Object.defineProperty({}, 'x', {
			enumerable: true,
			get() {
				calls++;
				return 1;
			},
		});
		expect(() => query.copyValue(value)).toThrow(TypeError);
		expect(() =>
			query.valueKey({
				toJSON() {
					calls++;
					return 'changed';
				},
			})
		).toThrow(TypeError);
		expect(() => query.valueKey([, 1])).toThrow(TypeError);
		const cycle: { self?: unknown } = {};
		cycle.self = cycle;
		expect(() => query.copyValue(cycle)).toThrow(TypeError);
		expect(() => query.copyValue(new Map())).toThrow(TypeError);
		expect(calls).toBe(0);
		const definition = query.define({
			fields: { value: query.field(Data) },
			filters: { value: [query.eq] },
			pagination: query.offset(),
		});
		expect((await definition.safeCreate({ filter: definition.condition('value', 'eq', value) })).success).toBe(false);
		expect(calls).toBe(0);
	});

	it('honors configured text, nesting, node and UTF-8 byte limits', async () => {
		expect(() => query.copyValue({ a: { b: 1 } }, { maximumValueDepth: 2 })).toThrow('deep');
		expect(() => query.copyValue([1, 2], { maximumValueNodes: 2 })).toThrow('nodes');
		expect(() => query.valueKey('雪雪', { maximumValueBytes: 10 })).toThrow('long');
		for (const invalid of [0, -1, Infinity, NaN, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
			expect(() => query.copyValue('x', { maximumValueNodes: invalid })).toThrow(RangeError);
		}
		const definition = query.define({
			fields: { text: query.field(schema.string()) },
			filters: { text: [query.eq] },
			pagination: query.offset(),
			maximumValueLength: 6000,
		});
		const value = await definition.create({ filter: definition.condition('text', 'eq', 'x'.repeat(5000)) });
		expect(await definition.parse(definition.encode(value))).toEqual(value);
		expect(definition.stringify(value).length).toBeGreaterThan(5000);
		expect(definition.inspect(value).normalized).toEqual(value);
	});

	it('rejects nested accessors in a flat HTTP parameter record before schema code runs', async () => {
		let reads = 0;
		let validations = 0;
		const definition = query.define({
			fields: {
				data: query.field(schema.define((value) => {
					validations++;
					return value;
				})),
			},
			filters: { data: [query.eq] },
			pagination: query.offset(),
		});
		const accessor = Object.defineProperty({}, 'secret', {
			enumerable: true,
			get() {
				reads++;
				return 'value';
			},
		});
		const result = await definition.safeParse({ 'filter[data][eq]': accessor });
		expect(result.success).toBe(false);
		expect(validations).toBe(0);
		expect(reads).toBe(0);
	});

	it('retains Date snapshot ownership in complete queries', async () => {
		const definition = query.define({
			fields: { data: query.field(Data) },
			filters: { data: [query.eq] },
			pagination: query.offset(),
		});
		const checked = await definition.create({ filter: definition.condition('data', 'eq', { at: new Date(1234) }) });
		(query.conjunction(checked.filter)?.[0]?.value as { at: Date }).at.setTime(0);
		expect((query.conjunction(checked.filter)?.[0]?.value as { at: Date }).at.getTime()).toBe(1234);
		const normalized = definition.normalize(checked);
		(query.conjunction(normalized.filter)?.[0]?.value as { at: Date }).at.setTime(0);
		expect((query.conjunction(normalized.filter)?.[0]?.value as { at: Date }).at.getTime()).toBe(1234);
	});

	it('preserves presence operators across the existing query URL representation', async () => {
		const definition = query.define({
			fields: { value: query.field(schema.string()) },
			filters: { value: [query.exists, query.isMissing] },
			pagination: query.offset(),
		});
		for (const operator of ['exists', 'isMissing'] as const) {
			const value = await definition.create({ filter: definition.condition('value', operator) });
			expect(await definition.parse(definition.encode(value))).toEqual(value);
		}
		expect(definition.validateAdapter(postgres.capabilities).valid).toBe(false);
	});

	it('rejects structured and path requirements in an adapter that implements only scalar columns', async () => {
		const definition = query.define({
			fields: { value: query.field(schema.object({ x: schema.number() }), { path: ['nested', 'value'] }) },
			filters: { value: [query.eq] },
			pagination: query.offset(),
		});
		const result = definition.validateAdapter(postgres.capabilities);
		expect(result.valid).toBe(false);
		if (!result.valid) {
			expect(result.issues.map((entry) => entry.code)).toEqual(['unsupported-structured-values', 'unsupported-path']);
		}
		const checked = await definition.create({ filter: definition.condition('value', 'eq', { x: 1 }) });
		expect(() => postgres.compile(checked, { table: ['items'], columns: { value: 'value' } })).toThrow('scalar');
	});
});
