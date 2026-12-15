import { expect } from '@std/expect';
import { describe, it } from 'node:test';

import * as robots from './mod.ts';

describe('@okikio/format/robots', () => {
	it('parses sitemap directives and preserves extension records', () => {
		const document = robots.parse(
			'User-agent: *\nDisallow: /private\nSitemap: https://example.com/sitemap.xml\nCrawl-delay: 2',
		);
		expect(robots.getSitemapUrls(document)).toEqual(['https://example.com/sitemap.xml']);
		expect(document.extensions).toEqual([{ field: 'crawl-delay', value: '2', line: 4 }]);
	});

	it('uses longest-match precedence and Allow on equal length', () => {
		const document = robots.parse('User-agent: *\nDisallow: /private\nAllow: /private/public\n');
		expect(robots.match(document, { userAgent: 'ExampleBot', url: 'https://example.com/private/a' })).toBe(false);
		expect(robots.match(document, { userAgent: 'ExampleBot', url: 'https://example.com/private/public/a' })).toBe(true);
	});
});

describe('robots matching specificity', () => {
	it('does not combine wildcard rules with a more-specific matching group', () => {
		const document = robots.parse(`
User-agent: *
Disallow: /private

User-agent: ExampleBot
Allow: /
`);
		expect(robots.match(document, { userAgent: 'ExampleBot/1.0', url: 'https://example.com/private' })).toBe(true);
		expect(robots.match(document, { userAgent: 'OtherBot/1.0', url: 'https://example.com/private' })).toBe(false);
	});
	it('preserves prefix, wildcard, terminal and literal metacharacter matching', () => {
		const cases: ReadonlyArray<readonly [string, string, boolean]> = [
			['/services', '/services/products', false],
			['/services$', '/services/products', true],
			['/services$', '/services', false],
			['/a*b$', '/axxb', false],
			['/a*b$', '/axxb/extra', true],
			['/a**b*', '/ab/extra', false],
			['*a*b$', '/ab', false],
			['/a*a$', '/a', true],
			['/a*a$', '/aa', false],
			['/a*b*c$', '/abxyc', false],
			['/a*b*c$', '/acb', true],
			['/a+$', '/a+', false],
			['/a+$', '/aaa', true],
			['/a$b', '/a$b/extra', false],
		];
		for (const [pattern, path, allowed] of cases) {
			const document = robots.parse(`User-agent: *\nDisallow: ${pattern}`);
			expect(robots.match(document, { userAgent: 'ExampleBot', url: `https://example.com${path}` })).toBe(allowed);
		}
	});
	it('bounds adversarial wildcard matching without regex backtracking', () => {
		const document = robots.parse(`User-agent: *\nDisallow: /${'*a'.repeat(32)}b$`);
		expect(robots.match(document, { userAgent: 'ExampleBot', url: `https://example.com/${'a'.repeat(256)}` })).toBe(
			true,
		);
		const larger = robots.parse(`User-agent: *\nDisallow: /${'*a'.repeat(1_000)}b$`);
		expect(robots.match(larger, { userAgent: 'ExampleBot', url: `https://example.com/${'a'.repeat(20_000)}` })).toBe(
			true,
		);
	});
	it('compares escaped and literal octets without treating reserved escapes as separators', () => {
		const document = robots.parse(
			'User-agent: *\nDisallow: /private\nDisallow: /café\nDisallow: /🌍\nDisallow: /a%2Fb$',
		);
		for (const path of ['/%70rivate', '/caf%c3%a9', '/%f0%9f%8c%8d', '/a%2fb']) {
			expect(robots.match(document, { userAgent: 'ExampleBot', url: 'https://example.com' + path })).toBe(false);
		}
		expect(robots.match(document, { userAgent: 'ExampleBot', url: 'https://example.com/a/b' })).toBe(true);
	});

	it('allows a URL when no group applies and keeps only distinct HTTP(S) sitemaps', () => {
		const document = robots.parse(
			'User-agent: OtherBot\nDisallow: /\nSitemap: ftp://example.com/s.xml\nSitemap: https://example.com/s.xml\nSitemap: https://example.com/s.xml',
		);
		expect(robots.match(document, { userAgent: 'ExampleBot', url: 'https://example.com/anything' })).toBe(true);
		expect(robots.getSitemapUrls(document)).toEqual(['https://example.com/s.xml']);
		expect(() => robots.match(document, { userAgent: 'ExampleBot', url: '/relative' })).toThrow(TypeError);
	});
});
