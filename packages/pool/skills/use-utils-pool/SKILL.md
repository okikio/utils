---
name: use-utils-pool
description: Reuse connections and other resources under a concurrency limit. Use when integrating or debugging @okikio/pool in TypeScript.
---

# @okikio/pool

Create the pool once under a service context. Acquire a lease under the caller's context and release it as soon as that call finishes. Returning the lease lets the next caller reuse the value.

Install with `npm install @okikio/pool`
or `deno add jsr:@okikio/pool`.

## Borrow one session

Use `pool.withLease` for one operation. Switch to `sessions.acquire(request)` when several steps
must share a lease. Disposing the lease returns its value to the pool.

```ts
import * as pool from '@okikio/pool';

await using sessions = await pool.create({
  ctx: owner,
  maximum: 2,
  maximumWaiting: 4,
  create: openSession,
  close: closeSession,
});
const label = await pool.withLease(
  sessions,
  request,
  (session) => session.label(' Ada '),
);
```

## Run the example

- [Reuse a session across requests](../reuse-request-sessions/SKILL.md)

## Look up an API

[Leases and acquisition limits](references/overview.md) · [Leases, pool options and instrumentation](references/types.md) · [All imports](references/imports.md)
