---
name: preserve-search-filters
description: Preserve repeated query parameters in a Fetch handler with @okikio/http. Parse the search string before coercing values to a single key per field.
---

# Keep repeated search filters in a Fetch handler

Parse the search string before coercing values to a single key per field. Decide which keys allow
several values. Pass the checked values to the application.

[Package guide](../use-utils-http/SKILL.md) · [Public imports](../use-utils-http/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/http`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/http
deno check main.ts
deno run main.ts
```

## Preserve repeated query parameters in a Fetch handler

```ts runnable
import { parseQuery } from '@okikio/http/request';

/** Preserve repeated tag values before the application chooses how to apply them. */
function search(incoming: Request): Response {
  const query = parseQuery(incoming);
  // A missing tag, one tag, and repeated tags have distinct parser shapes.
  // Normalize them for this endpoint.
  const rawTags = query.tag;
  let tags: readonly string[];
  if (rawTags === undefined) {
    tags = [];
  } else if (typeof rawTags === 'string') {
    tags = [rawTags];
  } else {
    tags = rawTags;
  }
  return Response.json({ filters: tags });
}

const outgoing = search(
  new Request('https://service.invalid/search?tag=art&tag=music'),
);
console.log(await outgoing.text());
```

Expected output

```text output
{"filters":["art","music"]}
```

## Integrate and deploy

In `search.ts`, keep `parseQuery` next to the request adapter. Pass the parsed tags to the search
service. In `main.ts` construct a real Request for the handler before attaching a listener.

Use the same handler behind a Fetch host. Send a URL with two tag parameters through the deployed proxy
and compare both values. If one disappears, inspect query normalization in the proxy and the adapter.

## Check the behavior

Submit two tags and verify their order. Test invalid input separately from transport errors. When
authenticating a webhook, preserve its original body bytes for verification.
