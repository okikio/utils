---
name: use-utils-hono
description: Mount Utils services and reuse Fetch middleware in Hono apps. Use when integrating or debugging @okikio/hono in TypeScript.
---

# @okikio/hono

Let Hono choose the route. Wrap the app once at the Fetch boundary and give the wrapped function to the host. Check both route output and policy headers.

Install with `npm install @okikio/hono @okikio/server hono@5`
or `deno add jsr:@okikio/hono jsr:@okikio/server npm:hono@5`.

## Wrap a Hono application

Keep `app.get` and the existing handlers. Give the host the function returned by `hono.fetch` so
the middleware sees each request. Calling the original app directly bypasses that wrapper.

```ts
import * as hono from '@okikio/hono';
import * as http from '@okikio/server/http';

const handler = hono.fetch(app, [http.securityHeaders()]);
const response = await handler(request);
```

## Run the example

- [Apply shared HTTP policy to a Hono route](../wrap-hono-routes/SKILL.md)

## Look up an API

[Routes, Fetch and error handling](references/overview.md) · [Routes and HTTP responses](references/types/routes.md) · [All imports](references/imports.md)
