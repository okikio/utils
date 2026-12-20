import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as attribute from '@okikio/capability/attribute';
import * as effects from '@okikio/capability/effect';
import * as aggregation from '@okikio/capability/aggregation';
import * as query from '@okikio/query';
import * as meter from './mod.ts';

describe('recording with reusable attributes', () => {
	it('preserves quantities, incomplete metadata and an accepted batch', async () => {
		const Browser = attribute.define({ id: 'browser', value: schema.oneOf(['http', 'chromium']) });
		const Bytes = meter.define({
			id: 'download.bytes',
			unit: 'byte',
			attributes: [attribute.use(Browser, { required: true })],
		});
		await using owner = context.create({ id: 'measurement' });
		const receipts: effects.EffectOccurrence[] = [];
		const ctx = effects.scope(owner, {
			effects: [meter.effect(Bytes)],
			emitter: {
				async emit(_ctx, occurrence) {
					receipts.push(occurrence);
				},
			},
		});
		const outcome = await meter.recordBatch(ctx, Bytes, [
			{ unit: 'byte', key: 'browser-known', value: 30, attributes: { browser: 'http' } },
			{ unit: 'byte', key: 'browser-missing', value: 100, attributes: { source: { name: 'manual' } } },
		], { maximumItems: 2, maximumBytes: 8192 });
		expect(outcome.status).toBe('accepted');
		expect(receipts).toHaveLength(2);
		expect(receipts[1]!.value).toMatchObject({
			value: 100,
			attributes: { source: { name: 'manual' } },
			attributeIssues: [
				{ code: 'missing-attribute', path: ['attributes', 'browser'] },
				{ code: 'unknown-attribute', path: ['attributes', 'source'] },
			],
		});
		const view = await meter.attributes(Bytes, { source: { name: 'manual' } });
		expect(view.values.browser).toBeUndefined();
		const complete = await meter.attributes(Bytes, { browser: 'http' });
		const browser: 'http' | 'chromium' | undefined = complete.values.browser;
		expect(browser).toBe('http');
		const rows = await Promise.all(receipts.map(async (occurrence) => {
			const stored = await effects.encode(occurrence);
			const reading = stored.value as { value: number; attributes?: unknown };
			const checked = await meter.attributes(Bytes, reading.attributes);
			return { browser: checked.values.browser, bytes: reading.value };
		}));
		const report = aggregation.define({
			id: 'bytes.by-browser',
			selection: query.selection({
				fields: {
					browser: query.field(schema.optional(schema.string())),
					bytes: query.field(schema.number()),
				},
			}),
			groupBy: ['browser'],
			measures: { bytes: aggregation.sum('bytes') },
		});
		const result = await aggregation.evaluate(report, rows);
		expect(result.groups.map((group) => [group.kind, group.measures.bytes.value])).toEqual([
			['group', 30],
			['unattributed', 100],
		]);
	});
});
