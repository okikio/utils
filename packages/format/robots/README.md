# `@okikio/format/robots`

A website's `robots.txt` tells crawlers which paths they may fetch. This module parses that text once and checks
any number of URLs against it. It does not download `robots.txt`, follow redirects or decide what an HTTP error
status means; your crawler owns those choices and passes the text in.

```ts
import * as robots from '@okikio/format/robots';

const rules = robots.parse(`
User-agent: *
Disallow: /private
Allow: /private/public
Sitemap: https://example.com/sitemap.xml
`);
console.log(robots.match(rules, { userAgent: 'ExampleBot/1.0', url: 'https://example.com/private/a' }));
console.log(robots.match(rules, { userAgent: 'ExampleBot/1.0', url: 'https://example.com/private/public/a' }));
console.log(robots.getSitemapUrls(rules));
```

This prints `false`, `true` and `[ "https://example.com/sitemap.xml" ]`.

## How a URL is matched

1. Groups whose `User-agent` token appears in your user agent apply; the longest token wins, and `*` applies when no
   named group does. With no applicable group, every URL is allowed.
2. Each Allow or Disallow pattern is compared with the URL's path and query. `*` matches any run of characters and
   a final `$` requires the path to end there.
3. The longest matching pattern wins. On a tie, Allow wins.

Wildcards are matched with plain substring searches, not regular expressions. A pattern such as `/*a*a*a…b$` takes
time in proportion to the path length. A backtracking regular expression for the same pattern can take seconds:
`robots.bench.ts` measures both. The rules follow Google's documented behavior and are covered by local tests,
but the matcher has not been run against Google's reference test corpus.

## What the parsed document keeps

`parse()` returns every `field: value` line with its line number in `records`. `groups` holds the user-agent
groups, and `sitemaps` holds the distinct absolute HTTP(S) Sitemap URLs. `extensions` holds the directives this
module does not interpret, such as `Crawl-delay`. Allow and Disallow lines before any `User-agent` line form a `*`
group.

Percent escapes for unreserved ASCII compare as the same literal character. Raw Unicode rule text compares as
escaped UTF-8, and an encoded slash remains distinct from a path separator. Fetching the rules and deciding what
to do when they cannot be fetched remain application responsibilities.
