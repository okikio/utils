---
name: invoke-checked-jobs
description: Call a typed job without starting a worker with @okikio/activity. Define the job once with input and output schemas.
---

# Save a title through a checked job

Define the job once with input and output schemas. Bind a store when you run it. Start with local
execution and keep the same contract when moving to a worker or HTTP.

[Package guide](../use-utils-activity/SKILL.md) · [Public imports](../use-utils-activity/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/activity @okikio/capability @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/activity jsr:@okikio/capability jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Call a typed job without starting a worker

```ts runnable
import * as activity from '@okikio/activity';
import * as resource from '@okikio/capability/resource';
import { SchemaValidationError } from '@okikio/schema';
import * as schema from '@okikio/schema';

const InputSchema = schema.object({ title: schema.string({ pattern: /\S/ }) });
const ReceiptSchema = schema.object({
  id: schema.string(),
  label: schema.string(),
});

// Describe the dependency first; the implementation below decides where its
// values live.
const Store = resource.define<{ save(label: string): Promise<string> }>({
  id: 'photo.store',
  description: 'Save a photo label and return its ID.',
});

const labels: string[] = [];
// Supply a local demo store. The declaration above describes the resource; this
// implementation creates it.
const StoreLive = resource.handler(Store, () => ({
  /** Keep demo data in memory; this method does not persist across process loss. */
  async save(label) {
    labels.push(label);
    return `asset-${labels.length}`;
  },
}));

const SaveTitle = activity.define({
  id: 'photo.save-title',
  version: '1',
  input: InputSchema,
  result: ReceiptSchema,
  resources: [Store],
});

// Bind behavior to the checked activity definition before running an attempt.
const SaveTitleLive = activity.handler(SaveTitle, async (ctx) => {
  const store = await ctx.get(Store);
  const label = ctx.input.title.trim().toUpperCase();
  return { id: await store.save(label), label };
});

// Share one lazily opened store across both calls; this scope owns its cleanup.
await using stores = await resource.open(StoreLive);
const receipt = await activity.invoke(SaveTitleLive, { title: 'Summer trip' }, {
  resources: stores.collection,
});
console.log(receipt.id, receipt.label);

// Check the rejected path too: validation must keep a blank title out of the
// store.
try {
  await activity.invoke(SaveTitleLive, { title: '   ' }, {
    resources: stores.collection,
  });
} catch (error) {
  if (!(error instanceof SchemaValidationError)) throw error;
  console.log('Empty title rejected');
}
console.log('Saved labels:', labels.join(','));
```

Expected output

```text output
asset-1 SUMMER TRIP
Empty title rejected
Saved labels: SUMMER TRIP
```

## Integrate and deploy

Put `SaveTitle`, its schemas and the `Store` resource in `contract.ts`. Export `SaveTitleLive` from
`save.ts`. Open the store once in `main.ts` and pass its collection to each `activity.invoke`.

Deploy the implementation with the worker that can reach the store. Give callers the contract alone. Try
a blank title after the first save and check that the store still has one row. For retries, give the
database a unique operation key.

## Check the behavior

Try an empty title. The input check should reject it before the store changes. An invalid output can
surface after a write, so give retried writes a stable key.
