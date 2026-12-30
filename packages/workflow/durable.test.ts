import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { decode, encode, OutcomeSchema } from './execution.ts';
import * as durable from './durable.ts';

describe('workflow durable snapshots', () => {
	it('rechecks the byte limit when a captured value crosses another boundary', () => {
		const page = { title: '東京', links: [1] };
		const captured = durable.snapshot(page, 'page');
		const bytes = new TextEncoder().encode(JSON.stringify({ kind: 'value', value: page })).byteLength;
		assert.deepEqual(decode(encode(captured, bytes)), captured);
		assert.throws(() => encode(captured, bytes - 1), { code: 'payload_limit' });
		assert.equal(decode(encode(undefined, 64)), undefined);
	});

	it('never trusts shallow freezes or a previously decoded database row', () => {
		const links = [1];
		const page = Object.freeze({ title: 'A', links });
		const row = { type: 'success', value: { kind: 'value', value: page } };
		const saved = OutcomeSchema.parse(row);
		links[0] = Infinity;
		assert.throws(() => OutcomeSchema.parse(row), TypeError);
		assert.throws(() => encode(page, 2048), TypeError);
		assert.equal(saved.type, 'success');
		if (saved.type === 'success') assert.equal(JSON.stringify(decode(saved.value)), '{"links":[1],"title":"A"}');
	});

	it('normalizes the numeric representation JSON persistence can reproduce', () => {
		const value = durable.snapshot(-0, 'value');
		assert.equal(value, 0);
		assert.equal(Object.is(value, -0), false);
		assert.throws(() => durable.snapshot(Number.POSITIVE_INFINITY, 'value'), TypeError);
	});

	it('rejects sparse and extra enumerable array state instead of silently dropping it', () => {
		const sparse = new Array<unknown>(1);
		assert.throws(() => durable.snapshot(sparse, 'value'), TypeError);

		const extended: unknown[] = ['kept'];
		Object.defineProperty(extended, 'note', { value: 'would be dropped', enumerable: true });
		assert.throws(() => durable.snapshot(extended, 'value'), TypeError);
	});

	it('rejects enumerable symbols and accessors without executing caller code', () => {
		const symbol = Symbol('hidden-state');
		const withSymbol = Object.create(null) as Record<string | symbol, unknown>;
		Object.defineProperty(withSymbol, symbol, { value: 'would be dropped', enumerable: true });
		assert.throws(() => durable.snapshot(withSymbol, 'value'), TypeError);

		let reads = 0;
		const accessor = Object.create(null) as Record<string, unknown>;
		Object.defineProperty(accessor, 'unsafe', {
			enumerable: true,
			get() {
				reads += 1;
				return 'executed';
			},
		});
		assert.throws(() => durable.snapshot(accessor, 'value'), TypeError);
		assert.equal(reads, 0);

		let arrayReads = 0;
		const accessorArray: unknown[] = ['safe'];
		Object.defineProperty(accessorArray, '0', {
			enumerable: true,
			get() {
				arrayReads += 1;
				return 'executed';
			},
		});
		assert.throws(() => durable.snapshot(accessorArray, 'value'), TypeError);
		assert.equal(arrayReads, 0);
	});

	it('preserves the existing plain-object, cycle, and immutable snapshot contract', () => {
		assert.throws(() => durable.snapshot(new Date('2000-01-01T00:00:00Z'), 'value'), TypeError);
		const cyclic: Record<string, unknown> = {};
		cyclic.self = cyclic;
		assert.throws(() => durable.snapshot(cyclic, 'value'), TypeError);

		const nested = durable.snapshot({ b: [2], a: 1 }, 'value') as Readonly<Record<string, unknown>>;
		assert.deepEqual(Object.keys(nested).sort(), ['a', 'b']);
		assert.equal(Object.isFrozen(nested), true);
		assert.equal(Object.isFrozen(nested.b), true);
	});
});
