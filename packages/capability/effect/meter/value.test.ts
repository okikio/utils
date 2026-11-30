import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import { readFile } from 'node:fs/promises';
import * as context from '@okikio/context';
import * as effects from '@okikio/capability/effect';
import * as meter from './mod.ts';

/** Read the stored examples of one published reading revision. */
async function fixtures(revision: number): Promise<readonly Record<string, unknown>[]> {
	const url = new URL(`./fixtures/revisions/meter-reading/${revision}.json`, import.meta.url);
	return JSON.parse(await readFile(url, 'utf8'));
}

/** Record through an emitter that keeps every accepted occurrence. */
async function recorded(definition: meter.MeterDefinition, value: meter.MeterInputValueType) {
	await using owner = context.create({ id: 'meter-value' });
	const ctx = effects.scope(owner, { effects: [meter.effect(definition)], emitter: { async emit() {} } });
	return await meter.record(ctx, definition, value, { key: 'k' });
}

describe('meter value kinds', () => {
	const Bytes = meter.define({ id: 'bytes', unit: 'byte', value: 'integer' });
	const Credits = meter.define({ id: 'credits', value: 'decimal', scale: 4 });
	const Legacy = meter.define({ id: 'legacy' });

	it('keeps number as the kind of a definition that declares none', () => {
		expect(Legacy.value).toBe('number');
		expect(meter.encodeValue(Legacy, 0.5)).toBe(0.5);
		expect(() => meter.encodeValue(Legacy, 1n)).toThrow(TypeError);
	});

	it('writes a safe integer as a number and a larger one as text', async () => {
		expect(meter.encodeValue(Bytes, 42n)).toBe(42);
		const above = (2n ** 53n + 1n).toString();
		expect(meter.encodeValue(Bytes, above)).toBe(above);
		const occurrence = await recorded(Bytes, 2n ** 64n - 1n);
		expect(occurrence.value).toMatchObject({ value: '18446744073709551615', revision: 2 });
		expect(meter.value(Bytes, occurrence.value as meter.MeterValueReadingType)).toBe(2n ** 64n - 1n);
	});

	it('rejects a fraction or an unsafe number for an integer meter', () => {
		expect(() => meter.encodeValue(Bytes, 1.5)).toThrow(TypeError);
		expect(() => meter.encodeValue(Bytes, 2 ** 53 + 2)).toThrow(TypeError);
		expect(() => meter.encodeValue(Bytes, '01')).toThrow(TypeError);
	});

	it('keeps decimal text exact and checks its digits', async () => {
		const occurrence = await recorded(Credits, '12.3456');
		expect(occurrence.value).toMatchObject({ value: '12.3456', revision: 2 });
		expect(meter.value(Credits, occurrence.value as meter.MeterValueReadingType)).toBe('12.3456');
		expect(() => meter.encodeValue(Credits, '1.23456')).toThrow(RangeError);
		expect(() => meter.encodeValue(Credits, '1'.repeat(39))).toThrow(RangeError);
		expect(() => meter.encodeValue(Credits, '1e3')).toThrow(TypeError);
	});

	it('requires a scale for decimal meters only', () => {
		expect(() => meter.define({ id: 'd', value: 'decimal' })).toThrow(TypeError);
		expect(() => meter.define({ id: 'i', value: 'integer', scale: 2 })).toThrow(TypeError);
		expect(() => meter.define({ id: 'd', value: 'decimal', scale: 39 })).toThrow(RangeError);
	});

	it('decodes every stored reading of revisions 1 and 2', async () => {
		for (const reading of await fixtures(1)) {
			expect(meter.MeterReadingSchema.parse(reading).at).toBe(reading.at);
		}
		const [large, decimal] = await fixtures(2);
		expect(meter.value(Bytes, meter.readingSchema('integer').parse(large))).toBe(2n ** 64n - 1n);
		expect(meter.value(Credits, meter.readingSchema('decimal', 4).parse(decimal))).toBe('12.3456');
	});
});

describe('meter readings from a newer writer', () => {
	it('keeps fields this release does not know', () => {
		const reading = meter.MeterReadingSchema.parse({ value: 1, at: '2026-01-01T00:00:00Z', source: 'agent' });
		expect(reading.value).toBe(1);
		expect((reading as Record<string, unknown>).source).toBe('agent');
		expect(meter.readingSchema('integer').parse({ value: '1', at: '2026-01-01T00:00:00Z', revision: 2, x: 1 }).value)
			.toBe('1');
	});
});

describe('reported meter observations', () => {
	it('retains exact integer totals when a required dimension is missing', async () => {
		const bytes = meter.define({
			id: 'report.bytes',
			unit: 'byte',
			value: 'integer',
			attributes: { region: { type: 'string', required: true } },
		});
		await using owner = context.create({ id: 'report' });
		const ctx = effects.scope(owner, { effects: [bytes.effect], emitter: { async emit() {} } });
		const rows = [];
		for (const amount of [2, 9007199254740993n]) {
			const fact = await meter.record(ctx, bytes, amount, { key: String(amount) });
			rows.push(meter.observation(bytes, fact));
		}
		expect(rows.map((row) => row.issues?.region)).toEqual(['missing', 'missing']);
		expect(rows.reduce((total, row) => total + BigInt(row.value), 0n)).toBe(9007199254740995n);
	});
});
