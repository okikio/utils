---
name: manage-workflow-resources
description: Share one live store across workflow activities with @okikio/capability. Use when deciding which host opens a client, who borrows it and when it closes.
---

# Share a store between activities

Define the resource once in `store.ts`. Import the same definition in every
activity that declares `resources: [Store]`. The executor owns the live client.
Keep only IDs and data in workflow history so a restart can open a new client.

Install with `npm install @okikio/capability` or `deno add jsr:@okikio/capability`.
Save this lifetime check as `store.ts` and run `deno run store.ts`.

```ts runnable
import * as resource from '@okikio/capability/resource';

const Store = resource.define<Map<string, string>>({
  id: 'photo.store',
  description: 'Remember titles for the current executor.',
});

let closed = 0;
const live = resource.handler(Store, ({ ctx }) => {
  const data = new Map<string, string>();
  ctx.defer(() => {
    data.clear();
    closed++;
  });
  return data;
});

{
  await using stores = await resource.open(live);
  const writer = await stores.get(Store);
  writer.set('asset-1', 'Summer');
  const reader = await stores.get(Store);
  console.log(reader === writer, reader.get('asset-1'), closed);
}
console.log(closed);
```

```text output
true Summer 0
1
```

## Connect the executor

In the host's `main.ts`, pass `stores.collection` as the local activity
provider's `resources`. Inside each activity, borrow with `await ctx.get(Store)`
so the caller's access checks apply. Stop the executor before leaving the
store's scope. A borrower closing the client would break the next activity.

Restart with a durable store and replay the same upload. A missing title
after restart indicates the data lived only in memory. A second write
requires checking the destination's deduplication key.

See the [package guide](../use-utils-capability/SKILL.md),
[provider contracts](../use-utils-capability/references/resource/providers.md)
and the [workflow example](https://github.com/okikio/utils/blob/main/packages/workflow/skills/replay-upload/SKILL.md).
