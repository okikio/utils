import { describe, it } from 'node:test';
import { expect } from '@std/expect';
import * as response from '../mod.ts';
import { BytesSchema, ItemSchema } from './suite-fixture.ts';

/** Register the suite headers cases in the parent suite. */
export function registerCases() {
	describe('response Vary merging', () => {
		it('deduplicates field names case-insensitively and preserves wildcard semantics', () => {
			expect(response.mergeVary('Accept-Encoding, Origin', 'origin', 'Accept')).toBe('Accept-Encoding, Origin, Accept');
			expect(response.mergeVary('*', 'Accept')).toBe('*');
			expect(() => response.mergeVary(null, 'bad field')).toThrow(TypeError);
		});
	});

	describe('HTTP status contracts', () => {
		it('provides portable Standard Schema status subsets without Zod coupling', async () => {
			expect(response.status.success.is(200)).toBe(true);
			expect(response.status.success.is(404)).toBe(false);
			expect(response.isProblemStatus(429)).toBe(true);
			expect(response.isContentlessStatus(304)).toBe(true);
			expect(response.informationalStatus.is(104)).toBe(true);
			expect(response.isContentlessStatus(200)).toBe(false);
			expect(await response.status.problem['~standard'].validate(503)).toEqual({ value: 503 });
			expect('issues' in await response.status.problem['~standard'].validate(200)).toBe(true);
			expect(response.status.problem['~standard'].jsonSchema.output({ target: 'draft-2020-12' })).toMatchObject({
				type: 'integer',
			});
		});
	});

	describe('response definitions and logical results', () => {
		it('retains exact definition identity without serializing metadata', () => {
			const Detail = response.ok(ItemSchema, { id: 'widgets:detail', description: 'Widget detail.' });
			const result = response.create(Detail, { id: 'widget_1' });
			expect(result).toEqual([{ id: 'widget_1' }, 200, {}]);
			expect(response.definitionOf(result)).toBe(Detail);
			expect(Object.keys(result)).toEqual(['0', '1', '2']);
		});

		it('keeps result identity private and rejects lookalike tuples', () => {
			const Detail = response.ok(ItemSchema, { id: 'widgets:identity', description: 'Widget identity.' });
			const result = response.create(Detail, { id: 'widget_1' });
			expect(response.is(result)).toBe(true);
			expect(response.is([{ id: 'widget_1' }, 200, {}])).toBe(false);
			expect(response.definitionOf(response.withHeaders(result, { ETag: '"widget-1"' }))).toBe(Detail);
		});

		it('supports focused empty, conditional, partial, redirect, and HTML definitions', () => {
			const Empty = response.noContent();
			const NotModified = response.notModified();
			const Partial = response.partialContent(BytesSchema, { description: 'Partial artifact bytes.' });
			const Html = response.html({ description: 'Callback complete.' });
			expect(response.create(Empty, undefined)).toEqual([null, 204, {}]);
			expect(response.create(NotModified, undefined)).toEqual([null, 304, {}]);
			expect(response.create(Partial, new Uint8Array([1, 2]))[1]).toBe(206);
			expect(response.create(Html, '<!doctype html><p>Done</p>')[2]).toEqual({
				'Content-Type': 'text/html; charset=utf-8',
			});

			const Redirect = response.redirect(303, { description: 'Continue to the result.' });
			expect(() => response.create(Redirect, undefined)).toThrow(TypeError);
			expect(response.create(Redirect, undefined, { location: '/result' })[2]).toEqual({ Location: '/result' });
		});

		it('normalizes create options before consuming caller configuration', () => {
			const Detail = response.ok(ItemSchema, { id: 'widgets:normalized-options', description: 'Normalized options.' });
			let reads = 0;
			const options = Object.create(null) as Record<string, unknown>;
			Object.defineProperty(options, 'headers', {
				enumerable: true,
				get() {
					reads += 1;
					return { 'X-Test': 'unsafe' };
				},
			});
			expect(() => Reflect.apply(response.create, undefined, [Detail, { id: 'widget_1' }, options])).toThrow(
				TypeError,
			);
			expect(reads).toBe(0);

			const location = new URL('https://service.invalid/original');
			const base = new URL('https://service.invalid/items');
			const created = response.create(Detail, { id: 'widget_1' }, {
				location,
				url: base,
				headers: new Headers({ 'X-Mode': 'one' }),
			});
			location.pathname = '/mutated';
			base.pathname = '/mutated';
			expect(created[2].Location).toBe('https://service.invalid/original');
		});

		it('preserves repeated fields and rejects header injection', () => {
			const Detail = response.ok(ItemSchema, { description: 'Widget detail.' });
			const result = response.create(Detail, { id: 'widget_1' }, {
				headers: [
					['Set-Cookie', 'access=one; Path=/'],
					['Set-Cookie', 'refresh=two; Path=/'],
				],
			});
			expect(response.headerValues(result[2], 'set-cookie')).toEqual([
				'access=one; Path=/',
				'refresh=two; Path=/',
			]);
			expect(response.headerEntries(result[2])).toEqual([
				['Set-Cookie', 'access=one; Path=/'],
				['Set-Cookie', 'refresh=two; Path=/'],
			]);
			expect(() => response.headers({ 'X-Test': 'safe\r\nInjected: yes' })).toThrow(TypeError);
		});

		it('rejects exotic header records without invoking accessors', () => {
			let reads = 0;
			const headers = Object.create(null) as response.ResponseHeaders;
			Object.defineProperty(headers, 'X-Test', {
				enumerable: true,
				get() {
					reads += 1;
					return 'unsafe';
				},
			});
			expect(() => response.headers(headers)).toThrow(TypeError);
			expect(reads).toBe(0);

			const inherited = Object.create({ 'X-Test': 'unsafe' }) as response.ResponseHeaders;
			expect(() => response.headers(inherited)).toThrow(TypeError);
		});

		it('observes caller header changes while retaining an independent admitted snapshot', () => {
			const values = ['first'];
			const caller = { 'X-Test': values };
			const admitted = response.headers(caller);
			expect(response.headerValues(caller, 'x-test')).toEqual(['first']);
			values.push('second');
			expect(response.headerValues(caller, 'x-test')).toEqual(['first', 'second']);
			expect(response.headerValues(admitted, 'x-test')).toEqual(['first']);
			values.push('private\r\nInjected: value');
			expect(() => response.toHeaders(caller)).toThrow(TypeError);
			expect(response.toHeaders(admitted).get('x-test')).toBe('first');

			const native = new Headers({ 'X-Test': 'native-first' });
			expect(response.headerValues(native, 'x-test')).toEqual(['native-first']);
			native.set('X-Test', 'native-second');
			expect(response.headerValues(native, 'x-test')).toEqual(['native-second']);
			const list: [string, string][] = [['X-Test', 'list-first']];
			expect(response.headerEntries(list)).toEqual([['X-Test', 'list-first']]);
			list[0]![1] = 'list-second';
			expect(response.headerEntries(list)).toEqual([['X-Test', 'list-second']]);
		});

		it('validates caller-frozen invalid and accessor-backed header records on every read', () => {
			const invalid = Object.freeze({ 'X-Test': 'private\r\nInjected: value' });
			for (const read of [response.headers, response.headerEntries, response.toHeaders]) {
				expect(() => read(invalid)).toThrow(TypeError);
			}
			let reads = 0;
			const accessor = Object.freeze({
				get 'X-Test'() {
					reads += 1;
					return 'unsafe';
				},
			});
			expect(() => response.headerValues(accessor, 'x-test')).toThrow(TypeError);
			expect(() => response.mergeHeaders(accessor)).toThrow(TypeError);
			expect(() => response.toHeaders(accessor)).toThrow(TypeError);
			expect(reads).toBe(0);
		});

		it('retains grouped record order and repeated cookies through owned reads and merges', () => {
			const admitted = response.headers([
				['x-z', 'first'],
				['set-cookie', 'session=one; Path=/'],
				['x-a', 'middle'],
				['X-Z', 'last'],
				['Set-Cookie', 'refresh=two; Path=/'],
				['10', 'ten'],
				['2', 'two'],
			]);
			const expected = [
				['2', 'two'],
				['10', 'ten'],
				['X-Z', 'first'],
				['X-Z', 'last'],
				['Set-Cookie', 'session=one; Path=/'],
				['Set-Cookie', 'refresh=two; Path=/'],
				['X-A', 'middle'],
			];
			expect(response.headerEntries(admitted)).toEqual(expected);
			expect(response.headerEntries(response.headers(admitted))).toEqual(expected);
			const merged = response.mergeHeaders(admitted, { 'x-z': 'replacement', 'x-extra': 'added' });
			expect(response.headerEntries(merged)).toEqual([
				['2', 'two'],
				['10', 'ten'],
				['X-Z', 'replacement'],
				['Set-Cookie', 'session=one; Path=/'],
				['Set-Cookie', 'refresh=two; Path=/'],
				['X-A', 'middle'],
				['X-Extra', 'added'],
			]);
			expect(response.headerValues(merged, 'set-cookie')).toEqual(['session=one; Path=/', 'refresh=two; Path=/']);
			const native = response.toHeaders(merged);
			expect(native.getSetCookie()).toEqual(['session=one; Path=/', 'refresh=two; Path=/']);
			expect(native.get('x-z')).toBe('replacement');
			expect(response.headerEntries(admitted)).toEqual(expected);
		});

		it('merges headers and metadata without losing body or definition identity', () => {
			const Detail = response.ok(ItemSchema, { description: 'Widget detail.', envelope: 'data' });
			const base = response.create(Detail, { id: 'widget_1' }, { meta: { source: 'postgres' } });
			const enriched = response.withMeta(response.withHeaders(base, { ETag: '"widget-1"' }), { durationMs: 12 });
			const resolved = response.finalize(enriched);
			expect(resolved.headers).toEqual({ Etag: '"widget-1"' });
			expect(resolved.body).toEqual({
				data: { id: 'widget_1' },
				meta: { source: 'postgres', durationMs: 12 },
			});
			expect(response.definitionOf(enriched)).toBe(Detail);
		});
	});

	describe('response pagination', () => {
		const Page = response.paginated(ItemSchema, { id: 'widgets:page', description: 'Widget page.' });

		it('automatically generates cursor links from the request URL', () => {
			const logical = response.create(Page, {
				kind: 'cursor',
				items: [{ id: 'a' }],
				cursor: 'current',
				limit: 20,
				hasMore: true,
				nextCursor: 'next',
				previousCursor: 'previous',
				total: 42,
			});
			const resolved = response.finalize(logical, {
				url: 'https://api.example.invalid/widgets?filter[status]=ready&cursor=current&limit=20#section',
			});
			expect(response.headerValues(resolved.headers, 'link')[0]).toContain('rel="self"');
			expect(response.headerValues(resolved.headers, 'link')[0]).toContain('cursor=next');
			expect(resolved.headers).toMatchObject({
				'X-Total-Count': '42',
				'Preference-Applied': 'count=exact',
			});
			expect(resolved.body).toMatchObject({
				data: [{ id: 'a' }],
				meta: { pagination: { kind: 'cursor', limit: 20, total: 42 } },
				links: {
					self: 'https://api.example.invalid/widgets?filter%5Bstatus%5D=ready&cursor=current&limit=20#section',
					next: 'https://api.example.invalid/widgets?filter%5Bstatus%5D=ready&cursor=next&limit=20#section',
				},
			});
		});

		it('uses an explicit URL override when a handler must generate links for another public URL', () => {
			const logical = response.create(Page, {
				kind: 'cursor',
				items: [],
				limit: 10,
				hasMore: true,
				nextCursor: 'next',
			}, { url: '/public/widgets?view=compact' });
			const resolved = response.finalize(logical, { url: 'https://internal.invalid/widgets' });
			expect((resolved.body as { links: response.PaginationLinks }).links.next).toBe(
				'/public/widgets?view=compact&cursor=next&limit=10',
			);
		});

		it('generates first, previous, next, and last links for exact offset pages', () => {
			const logical = response.create(Page, {
				kind: 'offset',
				items: [{ id: 'c' }],
				offset: 40,
				limit: 20,
				page: 3,
				source: 'page',
				hasMore: true,
				total: 137,
			});
			const resolved = response.finalize(logical, { url: '/widgets?sort=createdAt%3Adesc&page=3&per_page=20' });
			const links = (resolved.body as { links: response.PaginationLinks }).links;
			expect(links).toEqual({
				self: '/widgets?sort=createdAt%3Adesc&page=3&per_page=20',
				first: '/widgets?sort=createdAt%3Adesc&page=1&per_page=20',
				previous: '/widgets?sort=createdAt%3Adesc&page=2&per_page=20',
				next: '/widgets?sort=createdAt%3Adesc&page=4&per_page=20',
				last: '/widgets?sort=createdAt%3Adesc&page=7&per_page=20',
			});
			expect(resolved.headers).toMatchObject({
				'X-Total-Count': '137',
				'X-Per-Page': '20',
				'X-Page': '3',
				'X-Total-Pages': '7',
			});
		});

		it('supports custom link projection without making handlers build ordinary URLs', () => {
			const logical = response.create(Page, {
				kind: 'cursor',
				items: [],
				limit: 10,
				hasMore: true,
				nextCursor: 'next',
			}, {
				url: '/widgets',
				link: ({ relation, generated }) =>
					relation === 'next' && generated
						? `/signed?target=${encodeURIComponent(generated.pathname + generated.search)}`
						: undefined,
			});
			const links = (response.finalize(logical).body as { links: response.PaginationLinks }).links;
			expect(links.next).toContain('/signed?target=');
			expect(links.self).toBe('/widgets?limit=10');
		});
	});

	it('honors independent body/header pagination presentation policies', () => {
		const HeaderTotalsOnly = response.paginated(ItemSchema, {
			id: 'items:header-totals',
			description: 'Totals only in HTTP fields.',
			pagination: { links: 'header', totals: 'headers' },
		});
		const resolved = response.finalize(
			response.create(HeaderTotalsOnly, {
				kind: 'offset',
				items: [{ id: 'one' }],
				offset: 0,
				limit: 10,
				hasMore: false,
				total: 1,
			}),
			{ url: 'https://api.example.invalid/items?offset=0&limit=10' },
		);
		expect(resolved.headers['X-Total-Count']).toBe('1');
		expect(resolved.body).toMatchObject({
			data: [{ id: 'one' }],
			meta: { pagination: { kind: 'offset', limit: 10, hasMore: false, offset: 0, page: 1, perPage: 10 } },
		});
		expect((resolved.body as { meta: { pagination: Record<string, unknown> } }).meta.pagination.total).toBeUndefined();
		expect((resolved.body as Record<string, unknown>).links).toBeUndefined();
	});
}
