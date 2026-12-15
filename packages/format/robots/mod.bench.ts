/** Measure parsing of many Sitemap declarations and reuse of one parsed policy. @module */
import { deepStrictEqual } from 'node:assert';
import { bench, do_not_optimize, group } from 'mitata';
import { run } from '@okikio/tools/bench/package';
import { getSitemapUrls, match, parse } from '@okikio/format/robots';

const policy = 'User-agent: *\nDisallow: /private\nAllow: /private/public\nDisallow: /downloads/*.zip$';
const sitemapUrls = Array.from({ length: 4_000 }, (_, index) => `https://example.com/site-${index}.xml`);
const large = policy + '\n' + sitemapUrls.flatMap((url) => [`Sitemap: ${url}`, `Sitemap: ${url}`]).join('\n');
const rules = parse(policy);
const requests = ['/public', '/%70rivate/file', '/private/public/a', '/downloads/archive.zip', '/downloads/about'];
const urls = requests.map((path) => ({ userAgent: 'ExampleBot', url: 'https://example.com' + path }));

deepStrictEqual(getSitemapUrls(parse(large)), sitemapUrls);
deepStrictEqual(urls.map((url) => match(rules, url)), [true, false, true, false, true]);

group('robots.txt', () => {
	bench('parse 8,000 Sitemap directives with 4,000 distinct URLs', () => {
		do_not_optimize(getSitemapUrls(parse(large)));
	});
	bench('check five URLs against a parsed policy', () => {
		for (const url of urls) do_not_optimize(match(rules, url));
	});
});

await run();
