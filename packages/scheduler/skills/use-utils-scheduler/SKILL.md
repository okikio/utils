---
name: use-utils-scheduler
description: Limit concurrency, share capacity fairly, and queue jobs until they can run. Use when integrating or debugging @okikio/scheduler in TypeScript.
---

# @okikio/scheduler

A queue owns pending work. A claim gives one consumer responsibility for a single attempt. Record the outcome on that claim and keep the queue open until the caller receives it.

Install with `npm install @okikio/scheduler`
or `deno add jsr:@okikio/scheduler`.

## Finish a local queue item

Use `queue.local` when the items may disappear on restart. For a persistent queue, hand its
adapter to `queue.fifo`. Call `claim` on the adapter for a batch and settle each claim
explicitly.

```ts
import { queue } from '@okikio/scheduler';

await using jobs = queue.local<number, number>();
await jobs.add(21);
const attempt = await jobs.take();
if (!attempt) throw new Error('Missing claim');
await attempt.complete(attempt.value * 2);
```

## Run the example

- [Claim and complete one queued item](../claim-queue-work/SKILL.md)

## Look up an API

[Jobs and claims](references/queue/claims.md) · [Queue operations and errors](references/queue/operations.md) · [All imports](references/imports.md)
