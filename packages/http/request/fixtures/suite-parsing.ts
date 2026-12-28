import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as request from '../mod.ts';
import { expectAsyncIssue, expectIssue } from './suite-fixture.ts';

/** Register the suite parsing cases in the parent suite. */
export function registerCases() {
	describe('request wire parsing', () => {
		it('reads flags from the URL without consuming the incoming request body', async () => {
			const url = new URL('https://example.test/?tag&tag=');
			const input = new Request(url, { method: 'POST', body: 'unchanged' });
			for (const query of [url, input]) {
				expect(request.parseQuery(query, { bareQueryParameters: 'flag' })).toEqual({ tag: ['true', ''] });
			}
			expect(await input.text()).toBe('unchanged');
		});
		it('keeps prepared parsing budgets independent of later authored option changes', () => {
			const options = { maximumQueryParameters: 1 };
			const policy = request.limits(options);
			options.maximumQueryParameters = 2;
			expectIssue(() => request.parseQuery('?tag=one&tag=two', policy), 'too-many-query-parameters');
			expect(request.parseQuery('?tag=one&tag=two', options)).toEqual({ tag: ['one', 'two'] });
			options.maximumQueryParameters = -1;
			expect(() => request.limits(options)).toThrow(TypeError);
			expect(policy.maximumQueryParameters).toBe(1);
		});

		it('validates caller-frozen parsing records instead of treating freezing as authority', () => {
			const policy = request.limits({ maximumQueryParameters: 1 });
			const forged = Object.freeze({ ...policy, maximumQueryParameters: -1 });
			expect(() => request.parseQuery('?tag=one', forged)).toThrow(TypeError);
			let reads = 0;
			const accessor = Object.freeze({
				get maximumBodyBytes() {
					reads += 1;
					return 1;
				},
			});
			expect(() => request.limits(accessor)).toThrow(TypeError);
			expect(reads).toBe(0);
			expectIssue(
				() => request.parseQuery('?tag=one&tag=two', Object.freeze({ maximumQueryParameters: 1 })),
				'too-many-query-parameters',
			);
		});

		it('normalizes bounded headers and redacts credentials', () => {
			const headers = new Headers({ Authorization: 'Bearer secret', 'X-Test': 'value' });
			expect(request.parseHeaders(headers)).toEqual({ authorization: 'Bearer secret', 'x-test': 'value' });
			expect(request.redactHeaders(headers)).toEqual({ authorization: '[REDACTED]', 'x-test': 'value' });
			expect(() => request.parseHeaders(new Headers({ 'X-Large': '12345' }), { maximumHeaderValueBytes: 4 }))
				.toThrow(request.RequestTransportError);
		});

		it('rejects exotic parsing-option records without invoking accessors', () => {
			let reads = 0;
			const options = Object.create(null) as request.RequestParsingOptions;
			Object.defineProperty(options, 'maximumHeaders', {
				enumerable: true,
				get() {
					reads += 1;
					return 1;
				},
			});
			expect(() => request.parseHeaders(new Headers(), options)).toThrow(TypeError);
			expect(reads).toBe(0);

			const inherited = Object.create({ maximumHeaders: 1 }) as request.RequestParsingOptions;
			expect(() => request.parseHeaders(new Headers(), inherited)).toThrow(TypeError);
		});

		it('preserves repeated query values and enforces count/value bounds', () => {
			const query = new URLSearchParams();
			query.append('tag', 'one');
			query.append('tag', 'two');
			expect(request.parseQuery(query)).toEqual({ tag: ['one', 'two'] });
			expectIssue(() => request.parseQuery(query, { maximumQueryParameters: 1 }), 'too-many-query-parameters');
			expectIssue(
				() => request.parseQuery(new URLSearchParams({ q: 'abc' }), { maximumQueryValueLength: 2 }),
				'query-value-too-large',
			);
		});

		it('distinguishes bare query flags from explicit empty values', () => {
			expect(request.parseQuery('?loud')).toEqual({ loud: '' });
			expect(request.parseQuery('?loud=true')).toEqual({ loud: 'true' });
			expect(request.parseQuery('?loud=false')).toEqual({ loud: 'false' });
			expect(request.parseQuery('?loud=')).toEqual({ loud: '' });
			expect(request.parseQuery('?loud', { bareQueryParameters: 'flag' })).toEqual({ loud: 'true' });
			expectIssue(() => request.parseQuery('?loud', { bareQueryParameters: 'reject' }), 'invalid-parameter');
			expect(request.parseQuery('?flag&flag=false&tag=one%20two', { bareQueryParameters: 'flag' })).toEqual({
				flag: ['true', 'false'],
				tag: 'one two',
			});
		});

		it('keeps WHATWG query decoding while preserving raw flag syntax', () => {
			expect(request.parseQuery('?name=example+service&token=a%3Db%26c')).toEqual({
				name: 'example service',
				token: 'a=b&c',
			});
			expect(request.parseQuery('?a%3Db&encoded%26name=value', { bareQueryParameters: 'flag' })).toEqual({
				'a=b': 'true',
				'encoded&name': 'value',
			});
			const unusual = request.parseQuery('?=value&__proto__=safe&constructor=safe');
			expect(unusual['']).toBe('value');
			expect(unusual.__proto__).toBe('safe');
			expect(unusual.constructor).toBe('safe');
			expect(request.parseQuery('?flag&flag=&flag=true', { bareQueryParameters: 'flag' })).toEqual({
				flag: ['true', '', 'true'],
			});
			expectIssue(
				() => request.parseQuery(`?${'n'.repeat(5)}=value`, { maximumParameterLength: 4 }),
				'query-name-too-large',
			);
		});

		it('rejects invalid request policies instead of silently normalizing them', () => {
			expect(() => Reflect.apply(request.parseQuery, undefined, ['?flag', { bareQueryParameters: 'maybe' }]))
				.toThrow(TypeError);
			expect(() => Reflect.apply(request.parseCookies, undefined, ['session=one', { duplicates: 'merge' }]))
				.toThrow(TypeError);
			expect(() => Reflect.apply(request.parseCookies, undefined, ['session=one', { percentDecode: 'yes' }]))
				.toThrow(TypeError);
			expect(() => request.parseTraceState('vendor=value', -1)).toThrow(TypeError);
		});

		it('rejects exotic authorization and forwarding policies without invoking accessors', () => {
			let reads = 0;
			const authorization = Object.create(null) as { allowedSchemes?: readonly string[] };
			Object.defineProperty(authorization, 'allowedSchemes', {
				enumerable: true,
				get() {
					reads += 1;
					return ['Bearer'];
				},
			});
			expect(() => request.parseAuthorization('Bearer secret', authorization)).toThrow(TypeError);

			const forwarded = Object.create(null) as request.ForwardedHeaderPolicy;
			Object.defineProperty(forwarded, 'trust', {
				enumerable: true,
				get() {
					reads += 1;
					return true;
				},
			});
			expect(() => request.externalUrl(new Request('https://service.invalid'), forwarded)).toThrow(
				TypeError,
			);
			expect(reads).toBe(0);

			const inherited = Object.create({ trust: true }) as request.ForwardedHeaderPolicy;
			expect(() => request.externalUrl(new Request('https://service.invalid'), inherited))
				.toThrow(TypeError);
		});

		it('rejects accessor-backed authorization and forwarding allowlists without invoking elements', () => {
			let reads = 0;
			const schemes: string[] = [];
			Object.defineProperty(schemes, '0', {
				configurable: true,
				enumerable: true,
				get() {
					reads += 1;
					return 'Bearer';
				},
			});
			schemes.length = 1;
			expect(() => request.parseAuthorization('Bearer secret', { allowedSchemes: schemes }))
				.toThrow(TypeError);

			const hosts: string[] = [];
			Object.defineProperty(hosts, '0', {
				configurable: true,
				enumerable: true,
				get() {
					reads += 1;
					return 'service.invalid';
				},
			});
			hosts.length = 1;
			expect(() => request.externalUrl(new Request('https://service.invalid'), { trust: true, allowedHosts: hosts }))
				.toThrow(TypeError);
			expect(reads).toBe(0);
		});

		it('decodes canonical path parameters and rejects malformed encodings', () => {
			expect(request.parseParameters('/widgets/:widgetId', '/widgets/widget%201')).toEqual({ widgetId: 'widget 1' });
			expectIssue(() => request.parseParameters('/widgets/:widgetId', '/widgets/%E0%A4%A'), 'invalid-parameter');
		});

		it('parses cookies with explicit duplicate and percent-decoding policy', () => {
			expect(request.parseCookies('session=opaque; preference=compact; session=rotated')).toEqual({
				session: ['opaque', 'rotated'],
				preference: 'compact',
			});
			expect(request.parseCookies('name=example%20service', { percentDecode: true })).toEqual({
				name: 'example service',
			});
			expectIssue(() => request.parseCookies('session=one; session=two', { duplicates: 'reject' }), 'duplicate-cookie');
		});

		it('parses authorization syntax without exposing the credential through logging or JSON', () => {
			const parsed = request.parseAuthorization('Bearer very-secret', { allowedSchemes: ['Bearer'] })!;
			expect(parsed.scheme).toBe('Bearer');
			expect(parsed.normalizedScheme).toBe('bearer');
			expect(parsed.credential.reveal()).toBe('very-secret');
			expect(String(parsed.credential)).toBe('[REDACTED]');
			expect(JSON.stringify(parsed.credential)).toBe('"[REDACTED]"');
			expectIssue(
				() => request.parseAuthorization('Digest value', { allowedSchemes: ['Bearer'] }),
				'unsupported-authorization',
			);
		});

		it('reads and parses bounded JSON and repeated form values', async () => {
			const json = await request.parseJson(
				new Request('https://service.invalid', {
					method: 'POST',
					headers: { 'Content-Type': 'application/problem+json' },
					body: JSON.stringify({ ok: true }),
				}),
			);
			expect(json).toEqual({ ok: true });
			await expectAsyncIssue(
				request.parseJson(
					new Request('https://service.invalid', {
						method: 'POST',
						headers: { 'Content-Type': 'application/json' },
						body: '12345',
					}),
					{ maximumBodyBytes: 4 },
				),
				'body-too-large',
			);

			const form = await request.parseForm(
				new Request('https://service.invalid', {
					method: 'POST',
					headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
					body: 'tag=one&tag=two&name=example',
				}),
			);
			expect(form).toEqual({ tag: ['one', 'two'], name: 'example' });
		});

		it('accepts browser-scale request input with the default limits', async () => {
			const largeHeaderValue = 'h'.repeat(12 * 1024);
			expect(request.parseHeaders(new Headers({ Authorization: 'Bearer secret', 'X-Large': largeHeaderValue })))
				.toEqual({
					authorization: 'Bearer secret',
					'x-large': largeHeaderValue,
				});

			const queryValue = 'q'.repeat(6 * 1024);
			expect(request.parseQuery(new URLSearchParams({ search: queryValue }))).toEqual({ search: queryValue });

			const cookieValue = 'c'.repeat(10 * 1024);
			expect(request.parseCookies(`session=${cookieValue}; preference=compact`)).toEqual({
				session: cookieValue,
				preference: 'compact',
			});

			const jsonBody = JSON.stringify({ payload: 'b'.repeat(2 * 1024 * 1024) });
			const parsedJson = await request.parseJson(
				new Request('https://service.invalid', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: jsonBody,
				}),
			);
			expect(parsedJson).toEqual({ payload: 'b'.repeat(2 * 1024 * 1024) });

			const manyFields = new URLSearchParams();
			for (let index = 0; index < 300; index += 1) manyFields.append(`field${index}`, `${index}`);
			const parsedForm = await request.parseForm(
				new Request('https://service.invalid', {
					method: 'POST',
					headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
					body: manyFields,
				}),
			);
			expect(parsedForm.field0).toBe('0');
			expect(parsedForm.field299).toBe('299');
		});

		it('negotiates media types by quality and specificity', () => {
			expect(request.negotiateContent('text/html;q=0.8, application/json;q=1', ['text/html', 'application/json']))
				.toBe('application/json');
			expect(request.negotiateContent('application/*;q=0.5, text/html;q=0.5', ['application/json', 'text/html']))
				.toBe('text/html');
			expectIssue(() => request.negotiateContent('application/xml', ['application/json']), 'not-acceptable');
		});

		it('uses forwarded origin data only under an explicit trust policy', () => {
			const incoming = new Request('http://internal:8000/widgets', {
				headers: { 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'api.example.invalid' },
			});
			expect(request.externalUrl(incoming, { trust: false }).href).toBe('http://internal:8000/widgets');
			expect(
				request.externalUrl(incoming, {
					trust: true,
					allowedProtocols: ['https:'],
					allowedHosts: ['api.example.invalid'],
				}).href,
			).toBe('https://api.example.invalid/widgets');
			expectIssue(
				() => request.externalUrl(incoming, { trust: true, allowedHosts: ['other.example'] }),
				'untrusted-forwarded-header',
			);
		});
	});

	describe('request validation diagnostics', () => {
		it('normalizes transport and schema issues without copying rejected values', () => {
			const details = request.validationDetails('query', [
				{ code: 'query-value-too-large', message: 'The query value is too large.', path: ['filter', 'email'] },
				{ message: 'Expected a number.', path: [{ key: 'limit' }] },
			]);
			expect(details).toEqual([
				{
					source: 'query',
					code: 'query-value-too-large',
					message: 'The query value is too large.',
					path: ['filter', 'email'],
					location: 'query.filter.email',
					field: 'email',
				},
				{
					source: 'query',
					code: 'invalid-value',
					message: 'Expected a number.',
					path: ['limit'],
					location: 'query.limit',
					field: 'limit',
				},
			]);
			expect(JSON.stringify(details)).not.toContain('someone@example.com');
		});
	});
}
