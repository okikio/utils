---
name: use-utils-http
description: Build Fetch clients and handlers with helpers for headers, cookies, and webhooks. Use when integrating or debugging @okikio/http in TypeScript.
---

# @okikio/http

Parse at the request boundary before validating individual fields. Repeated query keys may carry several selections. Keep them together until the application decides their meaning.

Install with `npm install @okikio/http`
or `deno add jsr:@okikio/http`.

## Read repeated query values

Pass the incoming Request directly to `parseQuery`. For stored query text, pass its search
string. Set `bareQueryParameters` before converting to URLSearchParams if you need to distinguish
`?flag` from `?flag=`.

```ts
import { parseQuery } from '@okikio/http/request';

const filters = parseQuery(request);
```

## Run the example

- [Keep repeated search filters in a Fetch handler](../preserve-search-filters/SKILL.md)

## Look up an API

[Query and route parameters](references/request/parameters.md) · [Body parsing and size limits](references/request/parsing.md) · [All imports](references/imports.md)
