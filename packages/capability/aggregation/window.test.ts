import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as query from '@okikio/query';
import * as schema from '@okikio/schema';
import * as aggregation from './mod.ts';
import { periods } from './window.ts';

describe('calendar reports', () => {
	it('places a spring-forward day in its 23-hour local interval', async () => {
		const report = aggregation.define({
			id: 'downloads-per-day',
			selection: query.selection({ fields: { at: query.field(schema.number()) } }),
			time: 'at',
			window: aggregation.calendar('day', 'America/New_York'),
			measures: { count: aggregation.count() },
		});
		const start = Date.parse('2026-03-08T05:00:00Z');
		const end = Date.parse('2026-03-09T04:00:00Z');
		const result = await aggregation.evaluate(report, [{ at: start }, { at: end - 1 }, { at: end }, {}]);
		expect(result.groups[0]).toMatchObject({ period: { start, end }, measures: { count: { value: 2 } } });
		expect(result.groups[1]).toMatchObject({ period: { start: end }, measures: { count: { value: 1 } } });
		expect(result.groups[2]).toMatchObject({ kind: 'unattributed', measures: { count: { value: 1 } } });
	});

	it('keeps an autumn day, Monday-start week, and month bound to the named zone', () => {
		const at = Date.parse('2026-11-01T12:00:00Z');
		const zone = 'America/New_York';
		const range = (start: string, end: string) => [{ start: Date.parse(start), end: Date.parse(end) }];
		expect(periods(aggregation.calendar('day', zone), at))
			.toEqual(range('2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z'));
		expect(periods(aggregation.calendar('week', zone), at))
			.toEqual(range('2026-10-26T04:00:00Z', '2026-11-02T05:00:00Z'));
		expect(periods(aggregation.calendar('month', zone), at))
			.toEqual(range('2026-11-01T04:00:00Z', '2026-12-01T05:00:00Z'));
		expect(() => aggregation.calendar('day', 'Unknown/Zone')).toThrow(RangeError);
	});
});
