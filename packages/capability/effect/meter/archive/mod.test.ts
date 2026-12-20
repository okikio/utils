import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';
import * as attribute from '../../../attribute/mod.ts';
import * as effect from '../../mod.ts';
import * as meter from '../mod.ts';
import * as archive from './mod.ts';

describe('archiving admitted usage', () => {
	it('explains an old reading with its saved definition and keeps the measured amount', async () => {
		const Browser = attribute.define({ id: 'browser', value: schema.oneOf(['http', 'chromium']) });
		const Bytes = meter.define({
			id: 'download.bytes',
			unit: 'byte',
			attributes: [attribute.use(Browser, { required: true })],
		});
		const writer = await archive.create([Bytes]);
		await using owner = context.create({ id: 'archive' });
		const ctx = effect.scope(owner, { effects: [meter.effect(Bytes)], emitter: { async emit() {} } });
		const known = await meter.record(ctx, Bytes, 30, { key: 'known', attributes: { browser: 'http' } });
		const missing = await meter.record(ctx, Bytes, 100, { key: 'missing' });

		const NewBrowser = attribute.define({ id: 'browser', value: schema.oneOf(['chrome', 'safari']) });
		const NewBytes = meter.define({ id: Bytes.id, unit: 'byte', attributes: [attribute.use(NewBrowser)] });
		expect((await meter.attributes(NewBytes, { browser: 'http' })).issues[0]?.code).toBe('invalid-attribute');

		const expanded = await writer.record(missing);
		const compact = await writer.batch([known, missing]);
		expect(compact.definitions).toHaveLength(1);
		expect(compact.records.every((row) => !Object.hasOwn(row, 'definition'))).toBe(true);
		const restored = await archive.read(JSON.parse(JSON.stringify(compact)));
		expect(restored.map((row) => [row.key, row.value.value])).toEqual([['known', 30], ['missing', 100]]);
		expect(restored[1]).toEqual(expanded);
		expect(restored[0]?.definition).toBe(restored[1]?.definition);
		expect(archive.issues(restored[1]!)[0]).toMatchObject({
			code: 'missing-attribute',
			expected: { required: true, value: { enum: ['http', 'chromium'] } },
		});
		expect(Object.isFrozen(restored[1]?.value)).toBe(true);
		await expect(
			archive.read({ ...expanded, definition: { ...expanded.definition, digest: 'sha256:' + '0'.repeat(64) } }),
		)
			.rejects.toThrow(/does not match/);
		await expect(archive.read({ ...compact, definitions: [] })).rejects.toThrow(/missing definition/);
	});

	it('rejects unsupported definition rules and does not exceed the declared row or byte limits', async () => {
		const Native = attribute.define({ id: 'native', value: codec.identity(schema.define((value) => value)) });
		const Opaque = meter.define({ id: 'opaque', attributes: [attribute.use(Native)] });
		await expect(archive.create([Opaque])).rejects.toThrow();

		const Bytes = meter.define({ id: 'bytes' });
		const one = await effect.create(Bytes.effect, { value: 1, at: '2026-11-30T12:00:00Z' }, { key: 'one' });
		const writer = await archive.create([Bytes], { maximumRecords: 1 });
		await expect(writer.batch([one, one])).rejects.toThrow(/maximumRecords/);
		const encoded = await writer.batch([one]);
		const size = new TextEncoder().encode(JSON.stringify(encoded)).byteLength;
		await expect(archive.read(encoded, { maximumBytes: size - 1 })).rejects.toThrow(/maximumBytes/);
		expect((await archive.read(encoded, { maximumBytes: size }))[0]?.key).toBe('one');
	});
});
