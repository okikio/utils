import { expect } from '@std/expect';
import { describe, it } from 'node:test';

import * as response from './mod.ts';

describe('plain native responses', () => {
	it('writes JSON with a UTF-8 JSON content type and the given status', async () => {
		const value = response.json({ ok: true, name: 'café' }, { status: 201, statusText: 'Created' });
		expect(value.status).toBe(201);
		expect(value.statusText).toBe('Created');
		expect(value.headers.get('content-type')).toBe('application/json; charset=utf-8');
		expect(await value.text()).toBe('{"ok":true,"name":"café"}');
	});

	it('keeps a caller content type and indents when asked', async () => {
		const value = response.json([1], { headers: { 'Content-Type': 'application/problem+json' }, space: 2 });
		expect(value.headers.get('content-type')).toBe('application/problem+json');
		expect(await value.text()).toBe('[\n  1\n]');
	});

	it('rejects values without a JSON representation', () => {
		expect(() => response.json(undefined)).toThrow(TypeError);
		expect(() => response.json(() => 1)).toThrow(TypeError);
		expect(() => response.json(1n)).toThrow(TypeError);
	});

	it('writes an explicit body with repeated header fields', async () => {
		const value = response.body('Saved.', {
			status: 202,
			headers: [['Set-Cookie', 'a=1'], ['Set-Cookie', 'b=2'], ['Content-Type', 'text/plain']] as const,
		});
		expect(value.status).toBe(202);
		expect(value.headers.getSetCookie()).toEqual(['a=1', 'b=2']);
		expect(await value.text()).toBe('Saved.');
	});

	it('defaults an explicit body to status 200 with no headers added', async () => {
		const value = response.body(null);
		expect(value.status).toBe(200);
		expect([...value.headers]).toEqual([]);
	});

	it('rejects an invalid header name', () => {
		expect(() => response.body('x', { headers: { 'bad name': 'x' } })).toThrow(TypeError);
	});

	it('replaces a consumed body while keeping status and headers', async () => {
		const upstream = new Response('old', { status: 418, statusText: 'Teapot', headers: { 'X-Trace': 'abc' } });
		expect(await upstream.text()).toBe('old');
		const value = response.withBody(upstream, 'new');
		expect(value.status).toBe(418);
		expect(value.statusText).toBe('Teapot');
		expect(value.headers.get('x-trace')).toBe('abc');
		expect(await value.text()).toBe('new');
	});

	it('drops the inherited byte length and leaves the source body and headers untouched', async () => {
		const upstream = new Response('old', { headers: { 'Content-Length': '3' } });
		const value = response.withBody(upstream, 'longer');
		expect(upstream.bodyUsed).toBe(false);
		expect(upstream.headers.get('content-length')).toBe('3');
		expect(value.headers.get('content-length')).toBeNull();
		expect(await value.text()).toBe('longer');
		expect(await upstream.text()).toBe('old');
	});

	it('replaces headers when withBody receives them', () => {
		const upstream = new Response(null, { headers: { 'X-Trace': 'abc' } });
		const value = response.withBody(upstream, null, { 'X-Other': 'yes' });
		expect(value.headers.has('x-trace')).toBe(false);
		expect(value.headers.get('x-other')).toBe('yes');
	});

	it('rejects a non-Response source in withBody', () => {
		expect(() => response.withBody({ status: 200 } as never, null)).toThrow(TypeError);
	});
});
