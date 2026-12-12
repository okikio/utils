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
	const issues = [];
	for (const [index, attributes] of readings.entries()) {
		const occurrence = await meter.record(ctx, definition, 1, { key: `k${index}`, attributes });
		const reading = occurrence.value as meter.MeterValueReadingType;
		recorded.push(reading.attributes);
		issues.push(reading.issues);
	}
	await observe.flush();
	return { recorded, issues, warnings: reporter.records.map((event) => `${event.name}:${event.fields.attribute}`) };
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

	it('keeps incomplete readings and reports the affected dimensions', async () => {
		const Jobs = meter.define({
			id: 'jobs',
			attributes: { tenant: { type: 'string', required: true }, attempt: { type: 'integer', cardinality: 'high' } },
		});
		const { recorded, issues } = await run(Jobs, [{ attempt: 1 }, { tenant: 't', attempt: 1.5 }]);
		expect(recorded).toEqual([{ attempt: 1 }, { tenant: 't', attempt: 1.5 }]);
		expect(issues).toEqual([{ tenant: 'missing' }, { attempt: 'invalid' }]);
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

	it('keeps raw values, groups overflow as other and warns once', async () => {
		const Calls = meter.define({
			id: 'calls',
			attributes: { route: { type: 'string', limit: 2 }, operation: { type: 'string', cardinality: 'high' } },
		});
		const { recorded, warnings, issues } = await run(Calls, [
			{ route: '/a', operation: 'o1' },
			{ route: '/b', operation: 'o2' },
			{ route: '/c', operation: 'o3' },
			{ route: '/d', operation: 'o4' },
			{ route: '/a', operation: 'o5' },
		]);
		expect(recorded.map((attributes) => attributes?.route)).toEqual(['/a', '/b', '/c', '/d', '/a']);
		expect(meter.groupAttributes(Calls, recorded[2], issues[2])).toEqual({ route: 'other' });
		expect(recorded.map((attributes) => attributes?.operation)).toEqual(['o1', 'o2', 'o3', 'o4', 'o5']);
		expect(warnings).toEqual(['meter.attribute.overflow:route']);
		expect(meter.groupAttributes(Calls, { route: '/a', operation: 'o1' })).toEqual({ route: '/a' });
	});
});
