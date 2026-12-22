import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import { funnel, retention, sessions, transitions } from './mod.ts';

const event = (subject: string, at: number, name: string) => ({ subject, at, name });

describe('ordered event reports', () => {
	it('keeps exact-gap events together, sorts within subjects and counts missing attribution', () => {
		const report = sessions([event('a', 21, 'open'), event('a', 10, 'click'), {}, event('a', 0, 'open')], {
			gap: { milliseconds: 10 },
		});
		expect(report).toEqual({
			periods: [{ subject: 'a', start: 0, end: 10, count: 2 }, { subject: 'a', start: 21, end: 21, count: 1 }],
			coverage: { received: 4, unattributed: 1 },
		});
		expect(() => sessions([{}, {}], { gap: { milliseconds: 10 }, maximumRecords: 1 })).toThrow(RangeError);
	});

	it('matches repeated funnel steps to distinct events and accepts a later attempt', () => {
		const report = funnel([
			event('a', 0, 'open'),
			event('a', 2, 'open'),
			event('a', 9, 'open'),
			event('a', 10, 'buy'),
			event('b', 0, 'open'),
			event('b', 1, 'buy'),
		], { steps: ['open', 'open', 'buy'], within: { milliseconds: 8 } });
		expect(report.steps.map((step) => step.subjects)).toEqual([2, 1, 1]);
	});

	it('counts one return per period and excludes subjects whose period is still open', () => {
		const report = retention([
			event('a', 0, 'open'),
			event('a', 10, 'open'),
			event('a', 11, 'open'),
			event('a', 20, 'open'),
			event('b', 12, 'open'),
			event('b', 22, 'open'),
		], { enter: 'open', return: 'open', every: { milliseconds: 10 }, periods: 2, through: 30 });
		expect(report.periods).toEqual([{ period: 1, eligible: 1, returned: 1 }, { period: 2, eligible: 1, returned: 1 }]);
	});

	it('counts adjacent changes within each subject and preserves equal-time source order', () => {
		const report = transitions([
			event('a', 0, 'ready'),
			event('b', 1, 'waiting'),
			event('a', 1, 'ready'),
			event('a', 1, 'running'),
			event('a', 2, 'ready'),
			event('b', 2, 'ready'),
		]);
		expect(report.changes).toEqual([
			{ from: 'ready', to: 'running', count: 1 },
			{ from: 'running', to: 'ready', count: 1 },
			{ from: 'waiting', to: 'ready', count: 1 },
		]);
	});
});
