---
name: claim-queue-work
description: Claim one queued item and signal completion with @okikio/scheduler. Use concurrency limits for work ready to start, capacity for shared slots and a queue when admission and execution happen separately.
---

# Claim and complete one queued item

Use concurrency limits for work ready to start, capacity for shared slots and a queue when admission
and execution happen separately. Keep the job reference after admission.

[Package guide](../use-utils-scheduler/SKILL.md) · [Public imports](../use-utils-scheduler/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/scheduler`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/scheduler
deno check main.ts
deno run main.ts
```

## Claim one queued item and signal completion

```ts runnable
import { queue } from '@okikio/scheduler';

await using jobs = queue.local<number, number>();

// Admission creates the logical item; it has no answer yet.
const ref = await jobs.add(21);

// Taking an item grants an attempt. The result remains pending until that
// attempt completes.
const attempt = await jobs.take();
if (attempt === undefined) throw new Error('Expected the queued item.');

// Commit this attempt's answer to the local queue; this example has no
// persistent store.
await attempt.complete(attempt.value * 2);

console.log(await jobs.result(ref));
```

Expected output

```text output
42
```

## Integrate and deploy

Open `jobs` in `main.ts`. In `submit.ts`, keep the reference returned by `jobs.add`. In `consume.ts`,
check that `take` returned an attempt and complete it only after the side effect succeeds.

Keep this memory queue and its consumers in the same process. Drain work before exit. For independent
replicas or restart recovery, choose a durable queue first and test what happens if a consumer stops
after its write.

## Check the behavior

Complete the claimed attempt and read the result by reference. Exercise cancellation while waiting
for a slot. Choose a persistent store if a restart must preserve work.
