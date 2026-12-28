# `@okikio/hono`

If your application already uses Hono routes, you can keep them while sharing HTTP behavior with a portable Utils
service. This adapter wraps Hono Fetch handling with framework-neutral middleware and can mount a compiled Utils service
in a Hono application. Use it when you want one security-header or error policy without rewriting that policy for each
host.

## Install

Use native JSR imports in Deno or use the JSR CLI in an npm-compatible project. If you install from npm directly,
configure the [JSR compatibility registry](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for packages that depend on other JSR libraries.

```sh
deno add jsr:@okikio/hono    # Deno
npx jsr add @okikio/hono     # JSR in an npm-compatible project
npm install @okikio/hono     # npm registry
```

Use the same Hono major as the adapter. Version 0.1.4 uses Hono 4. This source checkout uses Hono 5.
When migrating an existing application, change Hono's `app.mount('/admin', handler)` to
`app.all('/admin/*', mount(handler))` with `mount` imported from `hono/mount`.
The Utils `hono.mount(app, runtime)` function still registers a compiled service.

Import the package as `@okikio/hono` after installing it. Select an adapter that your runtime provides when an
example uses host-specific APIs. [Run an example in your own project](https://github.com/okikio/utils/blob/main/docs/05-runtime.md#run-a-portable-example-in-your-own-project).

```text
Caller Request -> generic Fetch middleware -> Hono application -> Response
                                              | native Hono route
                                              | mounted Utils service route
Deployment host owns the listener; each service keeps its resource ownership.
```

The wrapper runs around the Hono application. A mounted service keeps its validated endpoint handlers and cleanup model;
Hono remains responsible for selecting its registered routes. The adapter does not convert every Hono feature into a
Utils feature or make the two routers interchangeable.

Hono is a web framework: `app.get(path, callback)` connects a URL to a function that produces an HTTP answer.
**Middleware** is another function around that call. It can inspect the request before the route runs and change the
response afterward. In the example, the route still makes the JSON body; the middleware adds a browser security header.
The wrapper receives a Web `Request` and returns a Promise of a Web `Response`. `await` waits for that answer.

## Keep a normal Hono route and share its HTTP policy

Keep `app.get` and the existing handlers. Give the host the function returned by `hono.fetch` so
the middleware sees each request. Calling the original app directly bypasses that wrapper.

Keep a familiar Hono health route and wrap its Fetch entry with the shared security-header policy. Calling it locally
shows the response body and headers without starting another server.

After the [checkout setup](https://github.com/okikio/utils/blob/main/README.md#work-on-the-repository), run `mise run prepare` from the root.
Save the next complete TypeScript block as
`packages/hono/example.ts`, then run `mise exec -- deno run packages/hono/example.ts`.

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

Expected output:

```text output
ok nosniff
```

The demo keeps `/health` as an ordinary Hono route. `hono.fetch()` wraps it with the generic security-header middleware.
The response JSON supplies `status: 'ok'`, and the wrapper supplies `X-Content-Type-Options: nosniff`, producing
`ok nosniff`. This shows one request passing through both owners. It does not start a listener. Add
`app.onError(hono.catchErrors())` when the host also needs the shared error policy.

## What each adapter actually does

| Call                      | Input and output                                           | One level deeper                                                                   |
| ------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `fetch(app, middleware?)` | Caller-owned Hono app → Web Fetch `Handler`                | Wraps `(request) => app.fetch(request)` using the generic middleware chain         |
| `mount(app, runtime)`     | Hono app and compiled `ServiceRuntime` → the same Hono app | Registers each runtime route and passes `ctx.req.raw` to its existing handler      |
| `catchErrors(options?)`   | Error policy → Hono `onError` callback                     | Turns other errors into safe responses and keeps Hono `HTTPException` responses intact |

The adapter neither converts your code into a different programming model nor takes ownership of the app. Hono routes
still receive Hono contexts. Mounted service handlers still receive their own validated inputs and declared resources.
`mount()` only registers handlers; it does not create or dispose the service runtime.

This narrow bridge means the security middleware in the example can also wrap a plain Fetch app, while the Hono route
keeps `ctx.json(...)`. Install only the bridge you need. If the app only needs Hono's own middleware and no shared
service, ordinary Hono code remains sufficient. See the [public source contracts](./mod.ts).

## Add shared policy to the existing Hono host

For an existing Hono API, use the adapter's Fetch wrapper to share [HTTP middleware](https://github.com/okikio/utils/blob/main/packages/server/http/README.md) with a
second service or an embedded tool. Keep Hono-native middleware where it uses Hono-specific context or routing features.
Configure logging and the network listener in the application host.

For a domain API with validated input and declared responses, build a [service](https://github.com/okikio/utils/blob/main/packages/server/service/README.md) and
register its routes with `hono.mount()`. Import the same service definition into a
[gateway](https://github.com/okikio/utils/blob/main/packages/server/gateway/README.md) when another host needs forwarding routes. Hono still owns route registration
order, so combine overlapping Hono and mounted routes deliberately. Read or cancel response bodies and dispose the
service runtime through its own owner.

[Choose related utilities by outcome](https://github.com/okikio/utils/blob/main/docs/07-outcomes.md). The
[complete mounted service](https://github.com/okikio/utils/blob/main/docs/packages/hono.md#give-the-same-health-route-a-portable-contract) supplies the
response definition, endpoint, implementation and owned runtime before registering any service route.

## Share HTTP policy while keeping Hono routes

A health route can stay native Hono while a larger service mounts its compiled contract. Both can share portable HTTP
policy.

Use native Hono features where they fit. Add Server when endpoints need checked contracts or another Fetch host must run
the same behavior.

Registration order matters. Keep listener startup, authentication, client construction, and shutdown with the host
application.

## Choose an entry point

Use the table to find a focused import for the job you need. Contract links open the exact public source, including its
options and types.

| Import         | Use it to                                                   | Exact contract       |
| -------------- | ----------------------------------------------------------- | -------------------- |
| `@okikio/hono` | Use the package entry shown in the complete examples above. | [Contract](./mod.ts) |
| `@okikio/hono/types` | Import public types for this capability; this entry does not start work. | [Contract](./types.ts) |

## Measure the adapter around Hono

The focused benchmarks measure successful and missing routes with fully consumed response bodies. The benchmark compares
against direct Hono with the same request/body work. The local comparison has no middleware. Composed security
middleware remains at root.

From the repository root, run the package's tests before you collect timings:

```sh
deno task --cwd=packages/hono test
deno task --cwd=packages/hono bench
```

These commands use package-owned fixtures and development dependencies. The
[benchmark protocol](https://github.com/okikio/utils/blob/main/docs/benchmarks/01-running.md#choose-a-comparison-that-answers-the-question) explains fair
comparisons, raw report collection and the limits of local measurements.

## Read further

The [Hono guide](https://github.com/okikio/utils/blob/main/docs/packages/hono.md) explains the model, manual
alternatives, and composition.
