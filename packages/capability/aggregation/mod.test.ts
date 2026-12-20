import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as query from '@okikio/query';
import { hr, min, ms } from '@okikio/duration';
import * as aggregation from './mod.ts';

/** Independent source declarations exercise the public API used by product reports. */
const Requests = query.selection({
	fields: {
		browser: query.field(schema.optional(schema.string())),
		bytes: query.field(schema.define((value) => {
			if (typeof value !== 'bigint') schema.reject('Expected an exact integer.');
			return value;
		})),
		duration: query.field(schema.optional(schema.number())),
		success: query.field(schema.optional(schema.union([schema.boolean(), schema.literal(null)]))),
		at: query.field(schema.number({ integer: true })),
		id: query.field(schema.string()),
	},
	filters: { success: [query.eq, query.isMissing] },
});

// A merged average must use contribution counts and weights rather than average finalized answers.
describe('owned calculation state', () => {
	it('merges unequal weighted populations without rounding exact quantities', () => {
		const definition = aggregation.weightedAverage('value', { weight: 'duration' });
		const first = aggregation.accumulate(definition), second = aggregation.accumulate(definition);
		first.record(10n, { weight: 50n });
		second.record(100n, { weight: 10n });
		first.merge(second);
		expect(first.result()).toEqual({ numerator: 25n, denominator: 1n });
		expect(second.result()).toEqual({ numerator: 100n, denominator: 1n });
		expect(first.count).toBe(2);
	});

	it('keeps integers beyond Number precision and exact decimal scale', () => {
		const integers = aggregation.accumulate(aggregation.sum());
		integers.record(9007199254740993n);
		integers.record(17n);
		expect(integers.result()).toBe(9007199254741010n);
		expect(integers.accuracy).toBe('exact');
		const decimals = aggregation.accumulate(aggregation.sum(undefined, { format: 'decimal', scale: 3 }));
		decimals.record('0.100');
		decimals.record('0.2');
		expect(decimals.result()).toBe('0.300');
		expect(decimals.accuracy).toBe('exact');
	});

	it('keeps arithmetic failures atomic and reports number arithmetic separately', () => {
		const sum = aggregation.accumulate(aggregation.sum());
		sum.record(1n);
		expect(() => sum.record(2)).toThrow(/mix/);
		expect(sum.result()).toBe(1n);
		expect(sum.count).toBe(1);
		const floating = aggregation.accumulate(aggregation.sum());
		floating.record(0.1);
		floating.record(0.2);
		expect(floating.accuracy).toBe('floating-point');
		expect(floating.result()).toBe(0.1 + 0.2);
	});

	it('returns an exact fraction for integer averages and null for zero weight', () => {
		const mean = aggregation.accumulate(aggregation.average());
		mean.record(1n);
		mean.record(2n);
		expect(mean.result()).toEqual({ numerator: 3n, denominator: 2n });
		const weighted = aggregation.accumulate(aggregation.weightedAverage('value', { weight: 'weight' }));
		weighted.record(999n, { weight: 0n });
		expect(weighted.result()).toBeNull();
		expect(() => weighted.record(1n, { weight: -1n })).toThrow();
		expect(weighted.count).toBe(1);
	});

	it('counts structured categories independent of object key order', () => {
		const values = aggregation.accumulate(aggregation.frequency());
		values.record({ a: false, b: [0, null] });
		values.record({ b: [0, null], a: false });
		values.record(false);
		values.record(0);
		values.record(null);
		expect(values.result().map((entry) => entry.count).sort()).toEqual([1, 1, 1, 2]);
	});

	it('does not truncate distinct or percentile results when budgets fill', () => {
		const categories = aggregation.accumulate(aggregation.distinct(undefined, { maximumValues: 1 }));
		categories.record('a');
		expect(() => categories.record('b')).toThrow(/maximumValues/);
		expect(categories.count).toBe(1);
		expect(categories.result()).toBe(1);
		const left = aggregation.accumulate(aggregation.percentile(undefined, 0.95, { maximumValues: 2 }));
		const right = aggregation.accumulate(aggregation.percentile(undefined, 0.95, { maximumValues: 2 }));
		left.record(1);
		right.record(2);
		right.record(3);
		expect(() => left.merge(right)).toThrow(/maximumValues/);
		expect(left.result()).toBe(1);
		expect(left.count).toBe(1);
	});

	it('merges histogram buckets and uses upper-inclusive boundaries', () => {
		const definition = aggregation.histogram(undefined, { boundaries: [100, 500] });
		const left = aggregation.accumulate(definition), right = aggregation.accumulate(definition);
		for (const value of [0, 100, 101]) left.record(value);
		for (const value of [500, 501]) right.record(value);
		left.merge(right);
		expect(left.result()).toEqual({ boundaries: [100, 500], counts: [2, 2, 1] });
		expect(() => aggregation.histogram(undefined, { boundaries: [100, 100] })).toThrow();
	});

	it('selects event time and stable keys rather than ingestion order', () => {
		const latest = aggregation.accumulate(aggregation.last());
		latest.record({ state: 'ready' }, { at: 20, key: 'b' });
		latest.record({ state: 'starting' }, { at: 10, key: 'z' });
		latest.record({ state: 'older tie' }, { at: 20, key: 'a' });
		expect(latest.result()).toEqual({ state: 'ready' });
		expect(() => latest.record({ state: 'conflict' }, { at: 20, key: 'b' })).toThrow(/conflicting/);
		expect(latest.count).toBe(3);
	});

	it('refuses fabricated merge state before reading its snapshot', () => {
		const target = aggregation.accumulate(aggregation.sum());
		target.record(2);
		const source = aggregation.accumulate(aggregation.sum());
		source.record(1);
		let reads = 0;
		const fake = {
			...source,
			snapshot() {
				reads++;
				return { ...source.snapshot(), total: { kind: 'number' as const, value: NaN } };
			},
		};
		expect(() => target.merge(fake as unknown as typeof source)).toThrow(/created by accumulate/);
		expect(reads).toBe(0);
		expect(target.result()).toBe(2);
		expect(target.count).toBe(1);
	});

	it('owns mutable dates in inputs, snapshots and finalized values', () => {
		const latest = aggregation.accumulate(aggregation.last());
		const date = new Date(1234);
		latest.record(date, { at: 1, key: 'a' });
		date.setTime(999);
		(latest.result() as Date).setTime(555);
		(latest.snapshot().latest!.value as Date).setTime(777);
		expect((latest.result() as Date).getTime()).toBe(1234);
	});
});

describe('grouped analytics', () => {
	it('calculates related measures in one input pass and reports incomplete fields', async () => {
		const report = aggregation.define({
			id: 'downloads',
			selection: Requests,
			groupBy: ['browser'],
			measures: {
				requests: aggregation.count(),
				bytes: aggregation.sum('bytes'),
				duration: aggregation.average('duration'),
				success: aggregation.frequency('success'),
			},
		});
		let consumed = 0;
		function* records() {
			for (
				const value of [{ browser: 'http', bytes: 10n, duration: 2, success: false }, {
					browser: 'http',
					bytes: 20n,
					success: null,
				}, { bytes: 100n, success: true }]
			) {
				consumed++;
				yield value;
			}
		}
		const result = await aggregation.evaluate(report, records());
		expect(consumed).toBe(3);
		expect(result.groups.length).toBe(2);
		const values = result.groups[0]!.measures;
		expect(values.requests.value).toBe(2);
		expect(values.bytes.value).toBe(30n);
		expect(values.duration).toEqual({ value: 2, received: 2, included: 1, incomplete: 1, accuracy: 'floating-point' });
		expect(values.success.value).toEqual([{ value: false, count: 1 }, { value: null, count: 1 }]);
		expect(result.groups[1]!.kind).toBe('unattributed');
		expect(result.groups[1]!.measures.bytes.value).toBe(100n);
		expect(result.coverage).toEqual({
			received: 3,
			filtered: 0,
			unknown: 0,
			included: 3,
			incomplete: 2,
			unattributed: 1,
		});
	});

	it('keeps missing outcomes unknown under negation', async () => {
		const report = aggregation.define({
			id: 'failures',
			selection: Requests,
			filter: query.not(Requests.condition('success', 'eq', true)),
			measures: { count: aggregation.count() },
		});
		const result = await aggregation.evaluate(report, [{ success: true }, { success: false }, {}]);
		expect(result.groups.length).toBe(1);
		expect(result.groups[0]!.measures.count.value).toBe(1);
		expect(result.coverage).toEqual({
			received: 3,
			filtered: 1,
			unknown: 1,
			included: 1,
			incomplete: 0,
			unattributed: 0,
		});
	});

	it('retains overflow quantities separately from an ordinary value named other', async () => {
		const report = aggregation.define({
			id: 'bounded',
			selection: Requests,
			groupBy: ['browser'],
			maximumGroups: 1,
			measures: { bytes: aggregation.sum('bytes'), count: aggregation.count() },
		});
		const result = await aggregation.evaluate(report, [{ browser: 'other', bytes: 10n }, {
			browser: 'http',
			bytes: 20n,
		}, { browser: 'chromium', bytes: 30n }]);
		expect(result.groups.length).toBe(2);
		expect(result.groups[0]!.dimensions).toEqual({ browser: 'other' });
		expect(result.groups[0]!.kind).toBe('group');
		expect(result.groups[1]!.dimensions).toEqual({});
		expect(result.groups[1]!.kind).toBe('overflow');
		expect(result.groups[1]!.measures.bytes.value).toBe(50n);
		expect(result.grouping).toEqual({ overflowed: true, groups: 1 });
	});

	it('uses half-open fixed windows and handles timestamps before the epoch', async () => {
		const report = aggregation.define({
			id: 'time',
			selection: Requests,
			time: 'at',
			window: aggregation.fixed(ms(10)),
			measures: { count: aggregation.count() },
		});
		const result = await aggregation.evaluate(report, [{ at: -1 }, { at: 0 }, { at: 9 }, { at: 10 }]);
		expect(result.groups.map((group) => [group.period, group.measures.count.value])).toEqual([
			[{ start: -10, end: 0 }, 1],
			[{ start: 0, end: 10 }, 2],
			[{ start: 10, end: 20 }, 1],
		]);
	});

	it('normalizes large window alignments without a rounded intermediate sum', () => {
		const width = ms(Number.MAX_SAFE_INTEGER);
		expect(aggregation.fixed(width, { offset: 2 }).offset).toBe(2);
		expect(aggregation.fixed(width, { offset: 4 }).offset).toBe(4);
		expect(aggregation.fixed(width, { offset: -1 }).offset).toBe(Number.MAX_SAFE_INTEGER - 1);
	});

	it('uses exact integer boundaries near the supported timestamp limit', async () => {
		const at = Number.MAX_SAFE_INTEGER - 10000;
		const width = 997;
		const report = aggregation.define({
			id: 'large-time',
			selection: Requests,
			time: 'at',
			window: aggregation.fixed(ms(width)),
			measures: { count: aggregation.count() },
		});
		const result = await aggregation.evaluate(report, [{ at }]);
		const start = BigInt(at) / BigInt(width) * BigInt(width);
		expect(result.groups[0]!.period).toEqual({ start: Number(start), end: Number(start + BigInt(width)) });
	});

	it('uses existing duration helpers for overlapping windows without multiplying input coverage', async () => {
		const window = aggregation.sliding({ duration: hr(1), step: min(30) });
		const report = aggregation.define({
			id: 'sliding',
			selection: Requests,
			time: 'at',
			window,
			measures: { count: aggregation.count() },
		});
		const result = await aggregation.evaluate(report, [{ at: 0 }]);
		expect(result.groups.length).toBe(2);
		expect(result.coverage.included).toBe(1);
		expect(result.groups.map((group) => group.measures.count.value)).toEqual([1, 1]);
	});

	it('does not interpret literal dots as paths', async () => {
		const selection = query.selection({
			fields: {
				'value.key': query.field(schema.string()),
				nested: query.field(schema.string(), { path: ['value', 'key'] }),
			},
			filters: {},
		});
		const report = aggregation.define({
			id: 'paths',
			selection,
			groupBy: ['value.key', 'nested'],
			measures: { count: aggregation.count() },
		});
		const result = await aggregation.evaluate(report, [{ 'value.key': 'literal', value: { key: 'nested' } }]);
		expect(result.groups[0]!.dimensions).toEqual({ 'value.key': 'literal', nested: 'nested' });
	});

	it('admits filters before opening the input iterator', async () => {
		let opened = false;
		const report = aggregation.define({
			id: 'bad-filter',
			selection: Requests,
			measures: { count: aggregation.count() },
			filter: { field: 'success', operator: 'gte', value: true } as never,
		});
		const input = {
			*[Symbol.iterator]() {
				opened = true;
				yield {};
			},
		};
		await expect(aggregation.evaluate(report, input)).rejects.toThrow();
		expect(opened).toBe(false);
	});

	it('closes an async source on cancellation and on exhausted record budgets', async () => {
		const control = new AbortController();
		let closed = 0;
		async function* input() {
			try {
				yield {};
				control.abort(new Error('stop'));
				yield {};
			} finally {
				closed++;
			}
		}
		const report = aggregation.define({
			id: 'cancel',
			selection: Requests,
			maximumRecords: 1,
			measures: { count: aggregation.count() },
		});
		await expect(aggregation.evaluate(report, input(), { signal: control.signal })).rejects.toThrow('stop');
		expect(closed).toBe(1);
		async function* excess() {
			try {
				yield {};
				yield {};
			} finally {
				closed++;
			}
		}
		await expect(aggregation.evaluate(report, excess())).rejects.toThrow(/maximumRecords/);
		expect(closed).toBe(2);
	});

	it('rejects retained-state and window exhaustion instead of returning a partial report', async () => {
		const report = aggregation.define({
			id: 'retained',
			selection: Requests,
			maximumRetainedValues: 1,
			measures: { values: aggregation.frequency('browser') },
		});
		await expect(aggregation.evaluate(report, [{ browser: 'a' }, { browser: 'b' }])).rejects.toThrow(
			/maximumRetainedValues/,
		);
		const windowed = aggregation.define({
			id: 'windows',
			selection: Requests,
			time: 'at',
			window: aggregation.fixed(ms(1)),
			maximumWindows: 1,
			measures: { count: aggregation.count() },
		});
		await expect(aggregation.evaluate(windowed, [{ at: 0 }, { at: 1 }])).rejects.toThrow(/maximumWindows/);
	});

	it('counts observations even when an optional measurement is undefined', async () => {
		let reads = 0;
		const row = Object.defineProperty({ duration: undefined }, 'unused', {
			enumerable: true,
			get() {
				reads++;
				return new Map();
			},
		});
		const report = aggregation.define({
			id: 'optional',
			selection: Requests,
			measures: { count: aggregation.count(), duration: aggregation.average('duration') },
		});
		const result = await aggregation.evaluate(report, [row]);
		expect(result.groups[0]!.measures.count.value).toBe(1);
		expect(result.groups[0]!.measures.duration.incomplete).toBe(1);
		expect(result.coverage.included).toBe(1);
		expect(reads).toBe(0);
	});

	it('owns calculation fields before asynchronous filter validation', async () => {
		const row = { accepted: true, amount: 5 };
		const selection = query.selection({
			fields: {
				accepted: query.field(schema.defineAsync(async (input) => {
					await Promise.resolve();
					row.amount = 100;
					return input;
				})),
				amount: query.field(schema.number()),
			},
			filters: { accepted: [query.eq] },
		});
		const report = aggregation.define({
			id: 'snapshot',
			selection,
			filter: selection.condition('accepted', 'eq', true),
			measures: { sum: aggregation.sum('amount') },
		});
		// Filter admission is also asynchronous; prepare it before supplying the source row.
		const input = {
			*[Symbol.iterator]() {
				row.amount = 5;
				yield row;
			},
		};
		const result = await aggregation.evaluate(report, input);
		expect(row.amount).toBe(100);
		expect(result.groups[0]!.measures.sum.value).toBe(5);
	});

	it('keeps expression and grouping containers outside individual value budgets', async () => {
		const selection = query.selection({
			fields: { amount: query.field(schema.number()), label: query.field(schema.string()) },
			filters: { amount: [query.eq] },
			maximumValueNodes: 1,
		});
		const filter = selection.condition('amount', 'eq', 1);
		await selection.create({ filter });
		const report = aggregation.define({
			id: 'small-operands',
			selection,
			filter,
			groupBy: ['amount', 'label'],
			measures: { count: aggregation.count() },
		});
		const result = await aggregation.evaluate(report, [{ amount: 1, label: 'first' }]);
		expect(result.groups[0]!.dimensions).toEqual({ amount: 1, label: 'first' });
		expect(result.groups[0]!.measures.count.value).toBe(1);
	});

	it('keeps larger child operand budgets through report definition ownership', async () => {
		const child = query.selection({
			fields: { value: query.field(schema.string()) },
			filters: { value: [query.eq] },
			maximumValueLength: 5000,
		});
		const selection = query.selection({
			fields: { id: query.field(schema.string()) },
			collections: { items: child },
			maximumValueLength: 64,
		});
		const value = 'x'.repeat(5000);
		const report = aggregation.define({
			id: 'nested-budget',
			selection,
			filter: selection.some('items', child.condition('value', 'eq', value)),
			measures: { count: aggregation.count() },
		});
		const result = await aggregation.evaluate(report, [{ items: [{ value }] }]);
		expect(result.groups[0]!.measures.count.value).toBe(1);
	});

	it('passes declared value budgets into reducers and returned categories', async () => {
		const selection = query.selection({ fields: { category: query.field(schema.string()) }, maximumValueLength: 5000 });
		const report = aggregation.define({
			id: 'large-category',
			selection,
			measures: { values: aggregation.frequency('category') },
		});
		const category = 'x'.repeat(5000);
		const result = await aggregation.evaluate(report, [{ category }]);
		expect(result.groups[0]!.measures.values.value).toEqual([{ value: category, count: 1 }]);
	});

	it('reports an empty ungrouped count without inventing a numeric sample', async () => {
		const report = aggregation.define({
			id: 'empty',
			selection: Requests,
			measures: { count: aggregation.count(), bytes: aggregation.sum('bytes') },
		});
		const result = await aggregation.evaluate(report, []);
		expect(result.groups.length).toBe(1);
		expect(result.groups[0]!.measures.count.value).toBe(0);
		expect(result.groups[0]!.measures.bytes.value).toBeNull();
		expect(result.coverage.received).toBe(0);
	});
});
