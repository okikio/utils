---
name: wrap-hono-routes
description: Add HTTP policy around a Hono route with @okikio/hono. Keep routing in Hono.
---

# Apply shared HTTP policy to a Hono route

Keep routing in Hono. Adapt the shared Fetch policy at the application boundary and register
middleware before the route it should cover.

[Package guide](../use-utils-hono/SKILL.md) · [Public imports](../use-utils-hono/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/hono @okikio/server hono@5`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.
Match Hono to your adapter. Use the command below with the Hono 5 adapter in this release.
If your registry or lockfile still selects adapter 0.1.4, replace `npm:hono@5` with `npm:hono@4`.
If type checking reports missing `mount` and `fire`, check the two resolved majors with `deno info main.ts`.

```sh
deno add jsr:@okikio/hono jsr:@okikio/server npm:hono@5
deno check main.ts
deno run main.ts
```

## Add HTTP policy around a Hono route

```ts runnable
import { Hono } from 'hono';
import * as hono from '@okikio/hono';
import * as http from '@okikio/server/http';

// Hono owns route matching. The wrapper adds HTTP middleware around its Fetch
// entry.
const app = new Hono();
app.get('/health', (ctx) => ctx.json({ status: 'ok' }));

// Wrap Hono's Fetch entry point. Hono still selects routes; this does not open
// a listener.
const fetch = hono.fetch(app, [http.securityHeaders()]);

// Exercise the app with an ordinary Request, then consume the response body.
const response = await fetch(new Request('https://service.invalid/health'));
console.log(
  (await response.json()).status,
  response.headers.get('x-content-type-options'),
);
```

Expected output

```text output
ok nosniff
```

## Integrate and deploy

Build routes in `app.ts`. In `main.ts` wrap the app once with `hono.fetch` and pass the resulting handler
to the host. The in-memory request below tests the same middleware chain without opening a port.

For Deno, call `Deno.serve(fetch)` after creating the handler and start with `deno run --allow-net
main.ts`. Check the route and security header through the deployed URL. If missing, check that the host
calls the wrapper.

## Check the behavior

Check both the response body and the policy header. Exercise an error response too so the adapter
preserves the application's status.
