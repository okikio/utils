import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as context from '@okikio/context';
import * as effects from '@okikio/capability/effect';
import * as instrument from '@okikio/telemetry/instrument';
import * as telemetry from '@okikio/telemetry';
import * as meter from './mod.ts';

/** Record readings through an in-memory emitter and a memory reporter, then return both. */
async function run(
	definition: meter.MeterDefinition,
	readings: readonly Readonly<Record<string, string | number | boolean>>[],
) {
	const reporter = telemetry.memory();
	const observe = instrument.create({ reporter });
	await using owner = context.create({ id: 'meter-attributes', instrument: observe });
	const ctx = effects.scope(owner, { effects: [meter.effect(definition)], emitter: { async emit() {} } });
	const recorded = [];
	for (const [index, attributes] of readings.entries()) {
		const occurrence = await meter.record(ctx, definition, 1, { key: `k${index}`, attributes });
		recorded.push((occurrence.value as meter.MeterValueReadingType).attributes);
	}
	await observe.flush();
	return { recorded, warnings: reporter.records.map((event) => `${event.name}:${event.fields.attribute}`) };
}

describe('meter attributes', () => {
	it('keeps unknown attributes and warns once per name', async () => {
		const Requests = meter.define({ id: 'requests', attributes: { region: { type: 'string' } } });
		const { recorded, warnings } = await run(Requests, [
			{ region: 'eu', tier: 'gold' },
			{ region: 'us', tier: 'free' },
		]);
		expect(recorded[1]).toEqual({ region: 'us', tier: 'free' });
		expect(warnings).toEqual(['meter.attribute.unknown:tier']);
	});

	it('rejects a missing required attribute or a wrong type', async () => {
		const Jobs = meter.define({
			id: 'jobs',
			attributes: { tenant: { type: 'string', required: true }, attempt: { type: 'integer', cardinality: 'high' } },
		});
		await expect(run(Jobs, [{ attempt: 1 }])).rejects.toThrow(TypeError);
		await expect(run(Jobs, [{ tenant: 't', attempt: 1.5 }])).rejects.toThrow(TypeError);
	});

	it('copies a deprecated attribute to its replacement on read', () => {
		const Bytes = meter.define({
			id: 'bytes',
			attributes: {
				zone: { type: 'string', deprecated: { since: '1.1.0', use: 'region' } },
				region: { type: 'string' },
			},
		});
		expect(meter.readAttributes(Bytes, { zone: 'eu' })).toEqual({ zone: 'eu', region: 'eu' });
		expect(meter.readAttributes(Bytes, { zone: 'eu', region: 'us' })).toEqual({ zone: 'eu', region: 'us' });
		expect(meter.groupAttributes(Bytes, { zone: 'eu' })).toEqual({ region: 'eu' });
		expect(() => meter.define({ id: 'x', attributes: { a: { type: 'string', deprecated: { since: '1', use: 'b' } } } }))
			.toThrow(TypeError);
	});

	it('moves values above the low cardinality limit to other and warns once', async () => {
		const Calls = meter.define({
			id: 'calls',
			attributes: { route: { type: 'string', limit: 2 }, operation: { type: 'string', cardinality: 'high' } },
		});
		const { recorded, warnings } = await run(Calls, [
			{ route: '/a', operation: 'o1' },
			{ route: '/b', operation: 'o2' },
			{ route: '/c', operation: 'o3' },
			{ route: '/d', operation: 'o4' },
			{ route: '/a', operation: 'o5' },
		]);
		expect(recorded.map((attributes) => attributes?.route)).toEqual(['/a', '/b', 'other', 'other', '/a']);
		expect(recorded.map((attributes) => attributes?.operation)).toEqual(['o1', 'o2', 'o3', 'o4', 'o5']);
		expect(warnings).toEqual(['meter.attribute.overflow:route']);
		expect(meter.groupAttributes(Calls, { route: '/a', operation: 'o1' })).toEqual({ route: '/a' });
	});
});
