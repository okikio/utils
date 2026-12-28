# `@okikio/format/robots`

Parse a website's robots.txt once, then check which URLs a crawler may fetch. The crawler fetches the policy,
handles redirects or HTTP errors, and passes the text to `parse()`.

From a prepared checkout, save this example as `example.ts` in the repository root and run
`mise exec -- deno run example.ts`. See the [checkout prerequisites](../../../README.md#work-on-the-repository).

```ts runnable
import * as robots from '@okikio/format/robots';

const rules = robots.parse(`
User-agent: *
Disallow: /private
Allow: /private/public
Sitemap: https://example.com/sitemap.xml
`);
console.log(
  robots.match(rules, {
    userAgent: 'ExampleBot/1.0',
    url: 'https://example.com/private/a',
  }),
);
console.log(
  robots.match(rules, {
    userAgent: 'ExampleBot/1.0',
    url: 'https://example.com/private/public/a',
  }),
);
console.log(JSON.stringify(robots.getSitemapUrls(rules)));
```

The first request is blocked. The more specific Allow rule permits the second request. The last line lists the
sitemap.

```text output
false
true
["https://example.com/sitemap.xml"]
```

## How a URL is matched

1. Groups whose User-agent token appears in the request's user agent apply. The longest token wins, and `*` applies
   when no named group does. With no applicable group, every URL is allowed.
2. Each Allow or Disallow pattern is compared with the URL's path and query. `*` matches any run of characters, and
   a final `$` requires the path to end there.
3. The longest matching pattern wins. On a tie, Allow wins.

An escape for an unreserved ASCII character compares as the same literal character. Raw Unicode in a rule compares
as UTF-8 bytes. An encoded slash remains distinct from a path separator.

Wildcard matching searches each part of the pattern in the remaining path and avoids regular expression
backtracking. The [benchmark](mod.bench.ts) measures sitemap parsing and reuse of a parsed policy.

## What the parsed document keeps

`records` keeps each line with a field and value, along with its line number. `groups` holds the user-agent groups.
`sitemaps` holds distinct absolute HTTP(S) sitemap URLs in first-seen order. `extensions` holds directives this
module does not interpret, such as Crawl-delay. Allow and Disallow lines before the first User-agent line form a `*`
group.
