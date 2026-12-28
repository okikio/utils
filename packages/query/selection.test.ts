import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as query from './mod.ts';
import * as selection from './selection/mod.ts';

/** One optional Boolean observation, independent of pagination and storage. */
const Outcomes = query.selection({
	fields: { success: query.field(schema.boolean()), other: query.field(schema.boolean()) },
	filters: {
		success: [query.eq, query.ne, query.exists, query.isMissing, query.isNull, query.isNotNull],
		other: [query.eq],
	},
});
/** Correlated item fields describe one item, not two unrelated flattened matches. */
const Item = query.selection({
	fields: { category: query.field(schema.string()), quantity: query.field(schema.number()) },
	filters: { category: [query.eq], quantity: [query.gte] },
});
const Orders = query.selection({
	fields: {},
	collections: { items: Item },
});

describe('portable query selection', () => {
	it('allows collection-only parents without exposing child fields', async () => {
		expect(Object.keys(Orders.fields)).toEqual([]);
		expect(Object.isFrozen(Orders.fields)).toBe(true);
		expect(await Orders.parse(new URLSearchParams())).toEqual({});
		const rejected = await Orders.safeParse(new URLSearchParams('filter[quantity][gte]=2'));
		expect(rejected.success).toBe(false);
		if (!rejected.success) expect(rejected.issues[0]?.code).toBe('unknown-field');
		expect(() => Reflect.apply(Orders.condition, Orders, ['quantity', 'gte', 2])).toThrow('not enabled');
	});

	it('rejects a definition with no fields or collections', () => {
		expect(() => query.selection({ fields: {} })).toThrow('at least one field');
		expect(() => query.selection({ fields: {}, collections: {} })).toThrow('at least one field');
		expect(() => query.define({ fields: {}, pagination: query.offset() })).toThrow('at least one field');
	});

	it('distinguishes missing, null, false, zero and an own undefined value', async () => {
		const records = [{}, { success: null }, { success: false }, { success: true }, { success: 0 }, {
			success: undefined,
		}];
		for (
			const [operator, expected] of [
				['isMissing', [true, false, false, false, false, false]],
				['exists', [false, true, true, true, true, true]],
				['isNull', ['unknown', true, false, false, 'unknown', 'unknown']],
				['isNotNull', ['unknown', false, true, true, 'unknown', 'unknown']],
			] as const
		) {
			const checked = await Outcomes.create({ filter: Outcomes.condition('success', operator) });
			expect(await Promise.all(records.map((record) => query.evaluate(Outcomes, checked, record)))).toEqual(expected);
			expect(Object.keys(checked)).toEqual(['filter']);
		}
		const equal = await Outcomes.create({ filter: Outcomes.condition('success', 'eq', false) });
		expect(await Promise.all(records.map((record) => Outcomes.evaluate(equal, record))))
			.toEqual(['unknown', false, true, false, 'unknown', 'unknown']);
	});

	it('retains unknown through every pair of Boolean outcomes', async () => {
		const left = Outcomes.condition('success', 'eq', true);
		const right = Outcomes.condition('other', 'eq', true);
		const and = await Outcomes.create({ filter: query.and(left, right) });
		const or = await Outcomes.create({ filter: query.or(left, right) });
		const not = await Outcomes.create({ filter: query.not(left) });
		const cases = [
			// Input record, AND, OR, NOT success. Missing fields have unknown values.
			[{ success: true, other: true }, true, true, false],
			[{ success: true, other: false }, false, true, false],
			[{ success: true }, 'unknown', true, false],
			[{ success: false, other: true }, false, true, true],
			[{ success: false, other: false }, false, false, true],
			[{ success: false }, false, 'unknown', true],
			[{ other: true }, 'unknown', true, 'unknown'],
			[{ other: false }, false, 'unknown', 'unknown'],
			[{}, 'unknown', 'unknown', 'unknown'],
		] as const;
		for (const [record, expectedAnd, expectedOr, expectedNot] of cases) {
			expect(await Outcomes.evaluate(and, record)).toBe(expectedAnd);
			expect(await Outcomes.evaluate(or, record)).toBe(expectedOr);
			expect(await Outcomes.evaluate(not, record)).toBe(expectedNot);
		}
	});

	it('reads explicit paths and literal dotted keys without getters or prototypes', async () => {
		let reads = 0;
		const definition = query.selection({
			fields: {
				'name.first': query.field(schema.string()),
				nested: query.field(schema.string(), { path: ['name', 'first'] }),
				value: query.field(schema.number(), { path: ['items', 0, 'value'] }),
			},
			filters: { 'name.first': [query.eq], nested: [query.eq, query.isMissing], value: [query.eq] },
		});
		const checked = await definition.create({
			filter: query.and(
				definition.condition('name.first', 'eq', 'literal'),
				definition.condition('nested', 'eq', 'nested'),
				definition.condition('value', 'eq', 0),
			),
		});
		expect(
			await definition.evaluate(checked, { 'name.first': 'literal', name: { first: 'nested' }, items: [{ value: 0 }] }),
		).toBe(true);
		const accessor = {
			get name() {
				reads++;
				return { first: 'nested' };
			},
		};
		expect(definition.get(accessor, 'nested')).toEqual({ status: 'invalid' });
		expect(definition.get(Object.create({ name: { first: 'nested' } }), 'nested')).toEqual({ status: 'missing' });
		const filter = await definition.create({ filter: definition.condition('nested', 'eq', 'nested') });
		expect(await definition.evaluate(filter, accessor)).toBe('unknown');
		expect(reads).toBe(0);
	});

	it('correlates every condition to the same element and preserves empty/unknown results', async () => {
		const child = query.and(Item.condition('category', 'eq', 'software'), Item.condition('quantity', 'gte', 2));
		const some = await Orders.create({ filter: Orders.some('items', child) });
		const every = await Orders.create({ filter: Orders.every('items', child) });
		const none = await Orders.create({ filter: Orders.none('items', child) });
		const split = { items: [{ category: 'software', quantity: 1 }, { category: 'hardware', quantity: 3 }] };
		expect(await Orders.evaluate(some, split)).toBe(false);
		expect(await Orders.evaluate(none, split)).toBe(true);
		expect(await Orders.evaluate(some, { items: [{ category: 'software', quantity: 2 }] })).toBe(true);
		expect(await Orders.evaluate(every, { items: [] })).toBe(true);
		expect(await Orders.evaluate(none, { items: [] })).toBe(true);
		expect(await Orders.evaluate(some, { items: [] })).toBe(false);
		expect(await Orders.evaluate(none, { items: [{ category: 'software' }] })).toBe('unknown');
		expect(await Orders.evaluate(some, {})).toBe('unknown');
		expect(await Orders.evaluate(some, { items: null })).toBe('unknown');
	});

	it('composes nested collection scopes and explicit collection paths', async () => {
		const Groups = query.selection({
			fields: {},
			collections: { orders: { selection: Orders, path: ['data', 'orders'] } },
		});
		const condition = await Groups.create({
			filter: Groups.some('orders', Orders.some('items', Item.condition('quantity', 'gte', 2))),
		});
		expect(await Groups.evaluate(condition, { data: { orders: [{ items: [{ quantity: 3 }] }] } })).toBe(true);
		const wrong = await Reflect.apply(Groups.safeCreate, Groups, [{
			filter: {
				kind: 'collection',
				collection: 'orders',
				operator: 'some',
				filter: { field: 'quantity', operator: 'gte', value: 2 },
			},
		}]);
		expect(wrong.success).toBe(false);
		expect(wrong.issues[0].code).toBe('unknown-field');
	});

	it('round trips scoped expressions and accepts existing simple bracket URLs', async () => {
		const value = await Orders.create({
			filter: query.not(Orders.none('items', Item.condition('quantity', 'gte', 2))),
		});
		const restored = await Orders.parse(Orders.encode(value));
		expect(restored).toEqual(value);
		expect(await Orders.parse(Object.fromEntries(Orders.encode(value)))).toEqual(value);
		expect(await Orders.evaluate(restored, { items: [{ quantity: 3 }] })).toBe(true);
		const presence = await Outcomes.parse(new URLSearchParams('filter[success][is_missing]='));
		expect(await Outcomes.evaluate(presence, {})).toBe(true);
		expect((await Outcomes.safeParse(new URLSearchParams('filter[success][exists]=&limit=2'))).success).toBe(false);
		expect((await Orders.safeParse(new URLSearchParams('filter=~json:null'))).success).toBe(false);
	});

	it('uses a schema inverse for selection URLs without validating outputs as inputs', async () => {
		const definition = query.selection({
			fields: {
				value: query.field(schema.transform(schema.string(), Number), {
					encode: String,
					outputJsonSchema: { type: 'number' },
				}),
			},
			filters: { value: [query.gte] },
		});
		const checked = await definition.create({ filter: definition.condition('value', 'gte', '10') });
		expect(await definition.evaluate(checked, { value: '12' })).toBe(true);
		expect(await definition.parse(definition.encode(checked))).toEqual(checked);
		expect(await definition['~standard'].validate(checked)).toEqual({ value: checked });
	});

	it('copies all referenced fields before asynchronous validation can change a later branch', async () => {
		const record = { first: 'yes', second: 'before' };
		let calls = 0;
		const first = schema.defineAsync(async (value) => {
			calls++;
			record.second = 'after';
			return value;
		});
		const definition = query.selection({
			fields: { first: query.field(first), second: query.field(schema.string()) },
			filters: { first: [query.eq], second: [query.eq] },
		});
		const checked = await definition.create({
			filter: query.and(
				definition.condition('first', 'eq', 'yes'),
				definition.condition('second', 'eq', 'before'),
				definition.condition('first', 'eq', 'yes'),
			),
		});
		record.second = 'before';
		calls = 0;
		expect(await definition.evaluate(checked, record)).toBe(true);
		expect(calls).toBe(1);
	});

	it('keeps retained Date operands unchanged when an exposed copy is mutated', async () => {
		const date = schema.define((value) => value instanceof Date ? value : schema.reject('Date required.'));
		const definition = query.selection({ fields: { at: query.field(date) }, filters: { at: [query.eq] } });
		const source = new Date('2026-01-01T00:00:00.000Z');
		const checked = await definition.create({ filter: definition.condition('at', 'eq', source) });
		source.setTime(0);
		if (checked.filter !== undefined && 'field' in checked.filter) (checked.filter.value as Date).setTime(1);
		expect(await definition.evaluate(checked, { at: new Date('2026-01-01T00:00:00.000Z') })).toBe(true);
	});

	it('rejects forged or differently owned checked values', async () => {
		const other = query.selection({ fields: Outcomes.fields, filters: Outcomes.filters });
		const checked = await Outcomes.create({ filter: Outcomes.condition('success', 'exists') });
		await expect(query.evaluate(other, checked, {})).rejects.toThrow('selected definition');
		await expect(query.evaluate(Outcomes, {}, {})).rejects.toThrow('selected definition');
	});

	it('checks complete authored structure before calling validators', async () => {
		let calls = 0;
		const field = query.field(schema.define((value) => {
			calls++;
			return value;
		}));
		const definition = query.selection({ fields: { value: field }, filters: { value: [query.eq] }, maximumFilters: 1 });
		const result = await definition.safeCreate({
			filter: query.or(definition.condition('value', 'eq', 1), definition.condition('value', 'eq', 2)),
		});
		expect(result.success).toBe(false);
		expect(calls).toBe(0);
		const cyclic: { kind: 'not'; filter?: unknown } = { kind: 'not' };
		cyclic.filter = cyclic;
		expect((await Reflect.apply(definition.safeCreate, definition, [{ filter: cyclic }])).success).toBe(false);
	});

	it('bounds complete collection work and never calls a slot getter', async () => {
		let calls = 0;
		const small = query.selection({ fields: Orders.fields, collections: { items: Item }, maximumCollectionItems: 2 });
		const checked = await small.create({ filter: small.some('items', Item.condition('quantity', 'gte', 2)) });
		await expect(small.evaluate(checked, { items: [{ quantity: 3 }, {}, {}] })).rejects.toThrow(
			'maximumCollectionItems',
		);
		const items = Object.defineProperty([{}], '0', {
			get() {
				calls++;
				return { quantity: 3 };
			},
		});
		expect(await small.evaluate(checked, { items })).toBe('unknown');
		expect(calls).toBe(0);
	});

	it('reports exact unsupported semantics before provider work', () => {
		expect(Orders.validateAdapter(selection.capabilities).valid).toBe(true);
		const result = Orders.validateAdapter({
			operators: ['eq', 'gte'],
			expressions: ['all', 'any', 'not'],
			unknown: true,
		});
		expect(result.valid).toBe(false);
		if (!result.valid) {
			expect(result.issues.map((entry) => entry.code)).toEqual([
				'unsupported-collection',
				'unsupported-collection',
				'unsupported-collection',
			]);
		}
		const unknown = Outcomes.validateAdapter({
			operators: ['eq', 'ne', 'exists', 'isMissing', 'isNull', 'isNotNull'],
			expressions: ['all', 'any', 'not'],
		});
		expect(unknown.valid).toBe(false);
		if (!unknown.valid) expect(unknown.issues[0]?.code).toBe('unsupported-unknown');
	});
});

describe('selection ownership and conformance edges', () => {
	it('snapshots authored expressions without charging their structure to one operand', async () => {
		let validations = 0;
		const source = query.selection({
			fields: {
				value: query.field(schema.define((value) => {
					validations++;
					return value;
				})),
			},
			filters: { value: [query.eq] },
			maximumValueNodes: 1,
		});
		const authored = source.condition('value', 'eq', 1);
		const copied = selection.snapshot(source, authored);
		expect(copied).toEqual(authored);
		expect(copied).not.toBe(authored);
		expect(validations).toBe(0);
		expect(await source.evaluate(await source.create({ filter: copied }), { value: 1 })).toBe(true);
	});

	it('preserves larger child operand policies when encoding a parent selection', async () => {
		const child = query.selection({
			fields: { text: query.field(schema.string()) },
			filters: { text: [query.eq] },
			maximumValueLength: 5000,
			maximumValueBytes: 100_000,
		});
		const parent = query.selection({ fields: Orders.fields, collections: { entries: child }, maximumValueLength: 64 });
		const text = '雪'.repeat(5000);
		const checked = await parent.create({
			filter: parent.snapshot(parent.some('entries', child.condition('text', 'eq', text))),
		});
		const restored = await parent.parse(parent.encode(checked));
		expect(await parent.evaluate(restored, { entries: [{ text }] })).toBe(true);
	});

	it('requires explicit path support for a collection alias', () => {
		const aliased = query.selection({
			fields: Orders.fields,
			collections: { lineItems: { selection: Item, path: ['items'] } },
		});
		expect(aliased.requirements().paths).toBe(true);
		const checked = aliased.validateAdapter({ ...selection.capabilities, paths: false });
		expect(checked.valid).toBe(false);
		if (!checked.valid) expect(checked.issues.map((entry) => entry.code)).toEqual(['unsupported-path']);
	});

	it('rejects a cloned private descriptor and owns collection configuration', async () => {
		const path = ['order', 'items'];
		const relationship = { selection: Item, path };
		const definition = query.selection({ fields: Orders.fields, collections: { lineItems: relationship } });
		const checked = await definition.create({
			filter: definition.some('lineItems', Item.condition('quantity', 'gte', 2)),
		});
		path[0] = 'changed';
		expect(await definition.evaluate(checked, { order: { items: [{ quantity: 3 }] } })).toBe(true);
		expect(Object.isFrozen(definition.collections.lineItems)).toBe(true);
		const clone = Object.create(Object.getPrototypeOf(definition), Object.getOwnPropertyDescriptors(definition));
		await expect(query.evaluate(clone, checked, {})).rejects.toThrow('query.selection');
	});

	it('enforces a child selection budget inside a wider parent budget', async () => {
		const child = query.selection({ fields: Item.fields, filters: Item.filters, maximumFilters: 1 });
		const parent = query.selection({ fields: Orders.fields, collections: { items: child }, maximumFilters: 10 });
		const value = await parent.safeCreate({
			filter: parent.some(
				'items',
				query.and(
					child.condition('category', 'eq', 'software'),
					child.condition('quantity', 'gte', 2),
				),
			),
		});
		expect(value.success).toBe(false);
		if (!value.success) expect(value.issues[0]?.code).toBe('too-many-filters');
	});

	it('shares each child record budget across its collections and deeper descendants', async () => {
		const child = query.selection({
			fields: Orders.fields,
			collections: { first: Item, second: Item },
			maximumCollectionItems: 1,
		});
		const parent = query.selection({ fields: Orders.fields, collections: { groups: child } });
		const checked = await parent.create({
			filter: parent.some(
				'groups',
				query.and(
					child.some('first', Item.condition('quantity', 'gte', 1)),
					child.some('second', Item.condition('quantity', 'gte', 1)),
				),
			),
		});
		await expect(parent.evaluate(checked, { groups: [{ first: [{ quantity: 1 }], second: [{ quantity: 1 }] }] }))
			.rejects.toThrow('maximumCollectionItems');
	});

	it('checks presence without requiring the present value to be portable', async () => {
		const checked = await Outcomes.create({ filter: Outcomes.condition('success', 'exists') });
		expect(await Outcomes.evaluate(checked, { success: () => false })).toBe(true);
		const missing = await Outcomes.create({ filter: Outcomes.condition('success', 'isMissing') });
		expect(await Outcomes.evaluate(missing, { success: () => false })).toBe(false);
	});

	it('implements structured equality and membership by typed content', async () => {
		const rows = query.selection({
			fields: { data: query.field(schema.define((value) => value)) },
			filters: { data: [query.eq, query.ne, query.in, query.nin] },
		});
		const equal = await rows.create({ filter: rows.condition('data', 'eq', { b: [1n], a: -0 }) });
		expect(await rows.evaluate(equal, { data: { a: -0, b: [1n] } })).toBe(true);
		expect(await rows.evaluate(equal, { data: { a: 0, b: [1n] } })).toBe(false);
		const included = await rows.create({ filter: rows.condition('data', 'in', [[1, 2], [3]]) });
		expect(await rows.evaluate(included, { data: [1, 2] })).toBe(true);
		expect(await rows.evaluate(included, { data: [2, 1] })).toBe(false);
	});

	it('implements ordered, text and null-safe membership semantics', async () => {
		const rows = query.selection({
			fields: { number: query.field(schema.nullable(schema.number())), text: query.field(schema.string()) },
			filters: {
				number: [query.gt, query.gte, query.lt, query.lte, query.between, query.in, query.nin, query.ne],
				text: [query.contains, query.icontains, query.startsWith, query.endsWith],
			},
		});
		const range = await rows.create({ filter: rows.condition('number', 'between', [2, 4]) });
		expect(await rows.evaluate(range, { number: 4 })).toBe(true);
		expect(await rows.evaluate(range, { number: null })).toBe('unknown');
		const included = await rows.create({ filter: rows.condition('number', 'in', [null, 2]) });
		expect(await rows.evaluate(included, { number: null })).toBe(true);
		const outside = await rows.create({ filter: rows.condition('number', 'nin', [null, 2]) });
		expect(await rows.evaluate(outside, { number: null })).toBe(false);
		for (
			const [operator, value] of [['contains', '%'], ['icontains', 'ADA'], ['startsWith', 'Ada'], [
				'endsWith',
				'%',
			]] as const
		) {
			const condition = await rows.create({ filter: rows.condition('text', operator, value) });
			expect(await rows.evaluate(condition, { text: 'Ada%' })).toBe(true);
		}
	});

	it('lets thrown validator defects propagate while rejection yields unknown', async () => {
		const fault = new Error('validator defect');
		const rows = query.selection({
			fields: {
				value: query.field(schema.define((value) => {
					if (value === 'throw') throw fault;
					return value === 'reject' ? schema.reject('Rejected.') : value;
				})),
			},
			filters: { value: [query.eq] },
		});
		const checked = await rows.create({ filter: rows.condition('value', 'eq', 'valid') });
		expect(await rows.evaluate(checked, { value: 'reject' })).toBe('unknown');
		await expect(rows.evaluate(checked, { value: 'throw' })).rejects.toBe(fault);
	});
});
