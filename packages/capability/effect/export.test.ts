import { expect } from '@std/expect';
import { describe, it } from 'node:test';
import * as schema from '@okikio/schema';
import * as contract from '@okikio/schema/contract';
import * as effects from './mod.ts';
import {
	contracts,
	decimalReading,
	effects as effectContracts,
	integerReading,
	meters,
	policy,
	reading,
} from './export.ts';
import * as meter from './meter/mod.ts';
import { MeterReadingSchema } from './meter/schema.ts';
import { PolicySchema } from '../resource/session/schema.ts';

describe('@okikio/capability/effect/export', () => {
	it('exports every package contract under the portable profile, cases included', async () => {
		for (const entry of contracts) {
			expect([entry.id, entry.issues()]).toEqual([entry.id, []]);
			expect(contract.run(entry.document(), entry.schema).filter((result) => !result.passed)).toEqual([]);
		}
		const { index } = await contract.bundle(contracts, {
			source: { repository: 'github.com/okikio/utils', commit: 'test' },
			generator: { name: 'test', version: '1' },
		});
		expect(index.entries.map((entry) => entry.id)).toEqual([
			'capability.effect.envelope',
			'capability.meter.reading',
			'capability.meter.reading.decimal',
			'capability.meter.reading.integer',
			'capability.session.policy',
			'capability.session.reference',
		]);
	});

	it('checks meter timestamps with the rfc3339-instant rule', () => {
		expect(reading.document().rules).toContain('rfc3339-instant');
		expect(MeterReadingSchema.parse({ value: 1, at: '2026-11-30T00:00:00.123456789123Z' }).at).toBe(
			'2026-11-30T00:00:00.123456789123Z',
		);
		expect(() => MeterReadingSchema.parse({ value: 1, at: '2026-02-30T00:00:00Z' })).toThrow(
			schema.SchemaValidationError,
		);
	});

	it('exports the integer and decimal kinds with named rules and no closure', () => {
		expect(integerReading.document().rules).toEqual(['safe-integer', 'integer-string', 'rfc3339-instant']);
		expect(decimalReading.document().rules).toEqual(['decimal-string', 'rfc3339-instant']);
		const value = (decimalReading.document().directions.input as { properties: { value: Record<string, unknown> } })
			.properties.value;
		expect(value['x-rule']).toEqual({ name: 'decimal-string', digits: 38, scale: 38 });
		expect(integerReading.schema.parse({ value: '123456789012345678901', at: '2026-11-30T00:00:00Z', revision: 2 }))
			.toMatchObject({ value: '123456789012345678901' });
		expect(() => integerReading.schema.parse({ value: '00', at: '2026-11-30T00:00:00Z', revision: 2 })).toThrow(
			schema.SchemaValidationError,
		);
	});

	it('builds one reading contract per meter with its own kind and scale', () => {
		const Cost = meter.define({ id: 'cost.usd', unit: 'USD', value: 'decimal', scale: 2 });
		const Count = meter.define({ id: 'rows.read', value: 'integer' });
		const [cost, count] = meters([Cost, Count]);
		expect(cost!.id).toBe('capability.meter.cost.usd');
		expect(cost!.issues()).toEqual([]);
		expect(cost!.schema.parse({ value: '1.25', at: '2026-11-30T00:00:00Z', revision: 2 })).toMatchObject({
			value: '1.25',
		});
		expect(() => cost!.schema.parse({ value: '1.255', at: '2026-11-30T00:00:00Z', revision: 2 })).toThrow(
			schema.SchemaValidationError,
		);
		expect(count!.document().rules).toContain('integer-string');
	});

	it('gives the session policy a constant default that other languages apply', () => {
		const input = policy.document().directions.input as { properties: Record<string, { default?: unknown }> };
		expect(input.properties.maximumBorrows!.default).toBe(1);
		expect(PolicySchema.parse({ leaseMs: 30, idleMs: 60, borrowMs: 90 }).maximumBorrows).toBe(1);
	});

	it('builds one envelope contract per effect with its own value schema', () => {
		const Saved = effects.define({ id: 'file.saved', value: schema.object({ path: schema.string() }) });
		const [saved] = effectContracts([Saved]);
		expect(saved!.id).toBe('capability.effect.file.saved');
		expect(saved!.schema.parse({ id: 'file.saved', key: 'k', value: { path: '/a' } })).toEqual({
			id: 'file.saved',
			key: 'k',
			value: { path: '/a' },
		});
		expect(() => saved!.schema.parse({ id: 'other', key: 'k', value: { path: '/a' } })).toThrow();
		const Bad = effects.define({ id: 'File:Saved', value: schema.object({}) });
		expect(() => effectContracts([Bad])).toThrow(contract.ContractError);
	});
});
