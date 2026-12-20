import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as schema from '@okikio/schema';
import * as attribute from '@okikio/capability/attribute';

const Browser = attribute.define({ id: 'browser', value: schema.oneOf(['http', 'chromium']) });

describe('attribute authoring', () => {
	it('keeps one schema and identity while each consumer chooses requiredness', () => {
		const required = attribute.use(Browser, { required: true });
		const optional = attribute.use(Browser);
		expect(required.definition).toBe(Browser);
		expect(optional.definition).toBe(Browser);
		expect(required.required).toBe(true);
		expect(optional.required).toBe(false);
		expect(Object.isFrozen(required)).toBe(true);
		expect(Object.isFrozen(Browser)).toBe(true);
	});

	it('owns its discriminant and rejects getters before reading options', () => {
		const extra = { id: 'browser', value: schema.string(), kind: 'effect' };
		expect(attribute.define(extra).kind).toBe('attribute');
		let reads = 0;
		const input = Object.defineProperty({ id: 'browser' }, 'value', {
			enumerable: true,
			get() {
				reads++;
				return schema.string();
			},
		});
		expect(() => attribute.define(input as unknown as Parameters<typeof attribute.define>[0])).toThrow();
		const definition = Object.defineProperty({ kind: 'attribute', value: schema.string() }, 'id', {
			enumerable: true,
			get() {
				reads++;
				return 'browser';
			},
		});
		expect(() => attribute.use(definition as unknown as attribute.AttributeDefinition)).toThrow();
		expect(reads).toBe(0);
		expect(() => attribute.use({ kind: 'attribute', id: 'mutable', value: schema.string() })).toThrow(/immutable/);
	});

	it('rejects duplicate, sparse and unresolved alias declarations', async () => {
		const use = attribute.use(Browser);
		await expect(attribute.prepare([use, use])).rejects.toThrow(/Duplicate/);
		await expect(attribute.prepare(new Array<attribute.AttributeUse>(1))).rejects.toThrow(/dense/);
		const deprecated = attribute.use(Browser, { deprecated: { since: '1', use: 'absent' } });
		await expect(attribute.prepare([deprecated])).rejects.toThrow(/must be declared/);
	});

	it('keeps raw data when required or invalid fields cannot be displayed', async () => {
		const source = { origin: { name: 'manual' }, browser: 42 };
		const checked = await attribute.prepare([attribute.use(Browser, { required: true })], source);
		expect(checked.raw.browser).toBe(42);
		expect(checked.values.browser).toBeUndefined();
		expect(checked.issues.map(({ code }) => code)).toEqual(['invalid-attribute', 'unknown-attribute']);
		source.origin.name = 'changed';
		expect(checked.raw.origin).toEqual({ name: 'manual' });

		const missing = await attribute.prepare([attribute.use(Browser, { required: true })]);
		expect(missing.issues[0]?.code).toBe('missing-attribute');
		expect(missing.raw).toEqual({});

		const admitted = await attribute.prepare([attribute.use(Browser)], { browser: 'http' });
		expect(admitted.values.browser).toBe('http');
	});
});
