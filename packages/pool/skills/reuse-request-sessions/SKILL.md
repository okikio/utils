---
name: reuse-request-sessions
description: Share a limited session pool between requests with @okikio/pool. Create the pool under a long-lived owner.
---

# Reuse a session across requests

Create the pool under a long-lived owner. Borrow for one operation and return the lease even on
error. Keep the session inside the borrower's lifetime.

[Package guide](../use-utils-pool/SKILL.md) · [Public imports](../use-utils-pool/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/context @okikio/pool`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/context jsr:@okikio/pool
deno check main.ts
deno run main.ts
```

## Share a limited session pool between requests

```ts runnable
import * as context from '@okikio/context';
import * as pool from '@okikio/pool';
await using owner = context.create({ id: 'notes' });
let opened = 0, closed = 0;
{
  await using sessions = await pool.create({
    ctx: owner,
    maximum: 1,
    maximumWaiting: 1,
    create: () => ({ id: ++opened, label: (text: string) => text.trim() }),
    close() {
      closed++;
    },
  });
  // Each callback returns the session to the pool, even if it throws.
  for (const note of [' Ada ', ' Lin ']) {
    await pool.withLease(sessions, owner, (session) => {
      console.log(session.id, session.label(note));
    });
  }
  console.log('Open:', opened, 'borrowed:', sessions.stats().leased);
}
// Exiting the pool scope closes the resource, rather than merely returning a
// lease.
console.log('Closed:', closed);
```

Expected output

```text output
1 Ada
1 Lin
Open: 1 borrowed: 0
Closed: 1
```

## Integrate and deploy

Create `sessions` in `main.ts` and give each request its own context. In `label.ts`, acquire the lease
inside the operation and finish all calls on its value before leaving the scope.

Start one pool per service process. Budget connections across replicas. Stop accepting work and let
outstanding leases return before disposing the pool. Force one label call to throw and check the leased
count returns to zero.

## Check the behavior

Run two sequential borrowers. Check that the session opens once, the borrowed count returns to zero
and closing the pool closes the session exactly once.
