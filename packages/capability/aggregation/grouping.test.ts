import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as query from '@okikio/query';
import { ms } from '@okikio/duration';
import * as aggregation from './mod.ts';

/** Restricted categories distinguish an unmatched value from an absent field. */
const Events = query.selection({
	fields: {
		browser: query.field(schema.union([
			schema.literal('http'),
			schema.literal('other'),
			schema.literal('unattributed'),
		])),
		region: query.field(schema.string()),
		bytes: query.field(schema.define((value) => {
			if (typeof value !== 'bigint') schema.reject('Expected an exact integer.');
			return value;
		})),
		duration: query.field(schema.optional(schema.number())),
		at: query.field(schema.number({ integer: true })),
		id: query.field(schema.string()),
		success: query.field(schema.optional(schema.boolean())),
	},
	filters: { success: [query.eq] },
});

describe('preserved aggregation contributions', () => {
	it('separates missing and unmatched dimensions from overflow and actual user values', async () => {
		const report = aggregation.define({
			id: 'preserved',
			selection: Events,
			groupBy: ['browser'],
			maximumGroups: 1,
			measures: { bytes: aggregation.sum('bytes'), count: aggregation.count() },
		});
		const input = [
			{ browser: 'unattributed', bytes: 10n },
			{ browser: 'http', bytes: 20n },
			{ bytes: 100n },
			{ browser: 'unrecognized', bytes: 200n },
			{ browser: undefined, bytes: 300n },
		];
		const original = input.map((record) => ({ ...record }));
		for (const record of input) Object.freeze(record);
		const result = await aggregation.evaluate(report, Object.freeze(input));
		expect(input).toEqual(original);
		expect(result.groups.map((group) => group.kind)).toEqual(['group', 'overflow', 'unattributed']);
		expect(result.groups[0]!.dimensions).toEqual({ browser: 'unattributed' });
		expect(result.groups[0]!.measures.bytes.value).toBe(10n);
		expect(result.groups[1]!.dimensions).toEqual({});
		expect(result.groups[1]!.measures.bytes.value).toBe(20n);
		const missing = result.groups.find((group) => group.kind === 'unattributed')!;
		expect(missing.dimensions).toEqual({});
		expect(missing.measures.bytes.value).toBe(600n);
		expect(missing.measures.count.value).toBe(3);
		expect(missing.issues).toHaveLength(2);
		expect(missing.issues).toContainEqual({ field: 'browser', role: 'group', reason: 'missing', records: 2 });
		expect(missing.issues).toContainEqual({ field: 'browser', role: 'group', reason: 'invalid', records: 1 });
		expect(Object.isFrozen(missing.issues)).toBe(true);
		expect(Object.isFrozen(missing.issues[0])).toBe(true);
		expect(result.coverage).toEqual({
			received: 5,
			filtered: 0,
			unknown: 0,
			included: 5,
			incomplete: 3,
			unattributed: 3,
		});
		expect(result.grouping).toEqual({ overflowed: true, groups: 1 });
	});

	it('collects all attribution issues while each measure keeps its own completeness', async () => {
		const report = aggregation.define({
			id: 'partial-measures',
			selection: Events,
			groupBy: ['browser', 'region'],
			measures: { count: aggregation.count(), bytes: aggregation.sum('bytes') },
		});
		const result = await aggregation.evaluate(report, [
			{},
			{ browser: 'unrecognized', region: 1, bytes: 20n },
			{ browser: 'http', bytes: 30n },
		]);
		expect(result.groups).toHaveLength(1);
		const group = result.groups.find((value) => value.kind === 'unattributed')!;
		expect(group.issues).toHaveLength(4);
		expect(group.issues).toContainEqual({ field: 'browser', role: 'group', reason: 'missing', records: 1 });
		expect(group.issues).toContainEqual({ field: 'browser', role: 'group', reason: 'invalid', records: 1 });
		expect(group.issues).toContainEqual({ field: 'region', role: 'group', reason: 'missing', records: 2 });
		expect(group.issues).toContainEqual({ field: 'region', role: 'group', reason: 'invalid', records: 1 });
		expect(group.measures.count).toEqual({ value: 3, received: 3, included: 3, incomplete: 0, accuracy: 'exact' });
		expect(group.measures.bytes).toEqual({ value: 50n, received: 3, included: 2, incomplete: 1, accuracy: 'exact' });
		expect(result.coverage).toEqual({
			received: 3,
			filtered: 0,
			unknown: 0,
			included: 3,
			incomplete: 3,
			unattributed: 3,
		});
		expect(result.grouping).toEqual({ overflowed: false, groups: 0 });
	});

	it('bounds attribution summaries by fields and reasons instead of unmatched values', async () => {
		const report = aggregation.define({
			id: 'bounded-issues',
			selection: Events,
			groupBy: ['browser', 'region'],
			maximumGroups: 1,
			measures: { count: aggregation.count() },
		});
		const input = Array.from(
			{ length: 128 },
			(_, index) => ({ browser: `unknown-${index}`, region: `region-${index}` }),
		);
		const result = await aggregation.evaluate(report, input);
		expect(result.groups).toHaveLength(1);
		const group = result.groups.find((value) => value.kind === 'unattributed')!;
		expect(group.dimensions).toEqual({});
		expect(group.measures.count.value).toBe(128);
		expect(group.issues).toEqual([{ field: 'browser', role: 'group', reason: 'invalid', records: 128 }]);
		expect(result.coverage.unattributed).toBe(128);
	});

	it('keeps unavailable time in one separate group without consuming a real window', async () => {
		const report = aggregation.define({
			id: 'window-attribution',
			selection: Events,
			groupBy: ['browser'],
			time: 'at',
			window: aggregation.fixed(ms(10)),
			maximumGroups: 1,
			maximumWindows: 1,
			measures: { bytes: aggregation.sum('bytes') },
		});
		const result = await aggregation.evaluate(report, [
			{ browser: 'http', bytes: 100n },
			{ browser: 'http', at: 1, bytes: 10n },
			{ at: 2, bytes: 20n },
			{ browser: 'http', at: 'invalid', bytes: 200n },
			{ at: 2.5, bytes: 300n },
		]);
		expect(result.groups).toHaveLength(3);
		expect(result.groups[0]!.measures.bytes.value).toBe(10n);
		const incomplete = result.groups.filter((group) => group.kind === 'unattributed');
		const timed = incomplete.find((group) => group.period !== undefined)!;
		expect(timed.period).toEqual({ start: 0, end: 10 });
		expect(timed.measures.bytes.value).toBe(20n);
		expect(timed.issues).toEqual([{ field: 'browser', role: 'group', reason: 'missing', records: 1 }]);
		const unknown = incomplete.find((group) => group.period === undefined)!;
		expect(Object.hasOwn(unknown, 'period')).toBe(false);
		expect(unknown.measures.bytes.value).toBe(600n);
		expect(unknown.issues).toHaveLength(3);
		expect(unknown.issues).toContainEqual({ field: 'at', role: 'time', reason: 'missing', records: 1 });
		expect(unknown.issues).toContainEqual({ field: 'at', role: 'time', reason: 'invalid', records: 2 });
		expect(unknown.issues).toContainEqual({ field: 'browser', role: 'group', reason: 'missing', records: 1 });
		expect(result.coverage).toEqual({
			received: 5,
			filtered: 0,
			unknown: 0,
			included: 5,
			incomplete: 4,
			unattributed: 4,
		});
		expect(result.grouping).toEqual({ overflowed: false, groups: 1 });
	});

	it('counts source coverage once while preserving each known sliding-window membership', async () => {
		const report = aggregation.define({
			id: 'sliding-attribution',
			selection: Events,
			groupBy: ['browser'],
			time: 'at',
			window: aggregation.sliding({ duration: ms(20), step: ms(10) }),
			maximumWindows: 2,
			measures: { bytes: aggregation.sum('bytes') },
		});
		const result = await aggregation.evaluate(report, [{ at: 0, bytes: 10n }, { bytes: 20n }]);
		expect(result.groups).toHaveLength(3);
		const known = result.groups.filter((group) => group.period !== undefined);
		expect(known.map((group) => group.period!.start).sort((a, b) => a - b)).toEqual([-10, 0]);
		for (const group of known) {
			expect(group.kind).toBe('unattributed');
			expect(group.measures.bytes.value).toBe(10n);
			expect(group.measures.bytes.received).toBe(1);
		}
		expect(result.groups.find((group) => group.period === undefined)!.measures.bytes.value).toBe(20n);
		expect(result.coverage).toEqual({
			received: 2,
			filtered: 0,
			unknown: 0,
			included: 2,
			incomplete: 2,
			unattributed: 2,
		});
	});

	it('keeps missing last-value ordering local to that measure in an unwindowed report', async () => {
		const report = aggregation.define({
			id: 'ordering',
			selection: Events,
			groupBy: ['browser'],
			time: 'at',
			key: 'id',
			measures: { bytes: aggregation.sum('bytes'), latest: aggregation.last('bytes') },
		});
		const result = await aggregation.evaluate(report, [
			{ browser: 'http', bytes: 10n },
			{ browser: 'http', bytes: 20n, at: 1, id: 'b' },
		]);
		expect(result.groups).toHaveLength(1);
		expect(result.groups[0]!.kind).toBe('group');
		expect(result.groups[0]!.measures.bytes.value).toBe(30n);
		expect(result.groups[0]!.measures.latest).toEqual({
			value: 20n,
			received: 2,
			included: 1,
			incomplete: 1,
			accuracy: 'exact',
		});
		expect(result.coverage).toEqual({
			received: 2,
			filtered: 0,
			unknown: 0,
			included: 2,
			incomplete: 1,
			unattributed: 0,
		});
	});

	it('keeps false and unknown filters excluded from attribution and arithmetic', async () => {
		const report = aggregation.define({
			id: 'selected-only',
			selection: Events,
			filter: Events.condition('success', 'eq', true),
			groupBy: ['browser'],
			measures: { bytes: aggregation.sum('bytes') },
		});
		const result = await aggregation.evaluate(report, [
			{ success: true, bytes: 10n },
			{ success: false, bytes: 20n },
			{ bytes: 100n },
		]);
		expect(result.groups).toHaveLength(1);
		expect(result.groups[0]!.measures.bytes.value).toBe(10n);
		expect(result.coverage).toEqual({
			received: 3,
			filtered: 1,
			unknown: 1,
			included: 1,
			incomplete: 1,
			unattributed: 1,
		});
	});

	it('retains empty arithmetic as incomplete without inventing a zero contribution', async () => {
		const report = aggregation.define({
			id: 'no-eligible-values',
			selection: Events,
			groupBy: ['browser'],
			measures: { bytes: aggregation.sum('bytes') },
		});
		const result = await aggregation.evaluate(report, [{}]);
		expect(result.groups[0]!.kind).toBe('unattributed');
		expect(result.groups[0]!.measures.bytes).toEqual({
			value: null,
			received: 1,
			included: 0,
			incomplete: 1,
			accuracy: 'exact',
		});
		expect(result.coverage).toEqual({
			received: 1,
			filtered: 0,
			unknown: 0,
			included: 0,
			incomplete: 1,
			unattributed: 1,
		});
	});

	it('preserves usable values without reading inherited or accessor dimensions', async () => {
		let reads = 0;
		const accessor = Object.defineProperty({ bytes: 10n }, 'browser', {
			get() {
				reads++;
				return 'http';
			},
		});
		const inherited = Object.assign(Object.create({ browser: 'http' }), { bytes: 20n });
		const report = aggregation.define({
			id: 'own-dimensions',
			selection: Events,
			groupBy: ['browser'],
			measures: { bytes: aggregation.sum('bytes') },
		});
		const result = await aggregation.evaluate(report, [accessor, inherited]);
		expect(reads).toBe(0);
		const group = result.groups.find((value) => value.kind === 'unattributed')!;
		expect(group.measures.bytes.value).toBe(30n);
		expect(group.issues).toContainEqual({ field: 'browser', role: 'group', reason: 'missing', records: 1 });
		expect(group.issues).toContainEqual({ field: 'browser', role: 'group', reason: 'invalid', records: 1 });
	});

	it('charges every reserved group to the same retained-value budget and closes failed sources', async () => {
		const report = aggregation.define({
			id: 'shared-retention',
			selection: Events,
			groupBy: ['browser'],
			time: 'at',
			window: aggregation.fixed(ms(10)),
			maximumGroups: 1,
			maximumWindows: 1,
			maximumRetainedValues: 3,
			measures: { ids: aggregation.frequency('id') },
		});
		const records = [
			{ browser: 'http', at: 0, id: 'a' },
			{ browser: 'other', at: 0, id: 'b' },
			{ at: 0, id: 'c' },
			{ browser: 'http', id: 'd' },
		];
		const result = await aggregation.evaluate(report, records.slice(0, 3));
		expect(result.groups.map((group) => group.kind)).toEqual(['group', 'overflow', 'unattributed']);
		let closed = false;
		async function* input() {
			try {
				yield* records;
			} finally {
				closed = true;
			}
		}
		await expect(aggregation.evaluate(report, input())).rejects.toThrow(/maximumRetainedValues/);
		expect(closed).toBe(true);
	});

	it('charges initial histogram buckets even when an unattributed record lacks the measured value', async () => {
		const report = aggregation.define({
			id: 'histogram-retention',
			selection: Events,
			time: 'at',
			window: aggregation.fixed(ms(10)),
			maximumRetainedValues: 3,
			measures: { duration: aggregation.histogram('duration', { boundaries: [1] }) },
		});
		await expect(aggregation.evaluate(report, [{ at: 0, duration: 1 }, {}])).rejects.toThrow(/maximumRetainedValues/);
	});

	it('keeps real windows bounded even when every record lacks grouping fields', async () => {
		const report = aggregation.define({
			id: 'unattributed-windows',
			selection: Events,
			groupBy: ['browser'],
			time: 'at',
			window: aggregation.fixed(ms(10)),
			maximumWindows: 1,
			measures: { count: aggregation.count() },
		});
		await expect(aggregation.evaluate(report, [{ at: 0 }, { at: 10 }])).rejects.toThrow(/maximumWindows/);
	});
});
