---
name: reopen-saved-state
description: Restore a saved draft after its owner closes with @okikio/storage. Choose a state store for one current value, a queue for attempts and workflow storage for recorded steps.
---

# Reopen a saved draft with a new owner

Choose a state store for one current value, a queue for attempts and workflow storage for recorded
steps. Keep the same key, contract and value schema when reopening.

[Package guide](../use-utils-storage/SKILL.md) · [Public imports](../use-utils-storage/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/context @okikio/schema @okikio/storage`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/context jsr:@okikio/schema jsr:@okikio/storage
deno check main.ts
deno run main.ts
```

## Restore a saved draft after its owner closes

```ts runnable
import * as state from '@okikio/context/state';
import * as stores from '@okikio/storage/state';
import * as schema from '@okikio/schema';

// This store outlives each state view, but its data still belongs to this
// process.
const store = stores.memory();
{
  await using draft = await state.open({
    store,
    contract: 'draft.v1',
    value: schema.string(),
    initial: () => '',
  });
  await draft.set('Saved title');
}
// Reopen the same contract after the first view closes; the store supplies the
// saved snapshot.
await using restored = await state.open({
  store,
  contract: 'draft.v1',
  value: schema.string(),
});
console.log(restored.reader.get());
```

Expected output

```text output
Saved title
```

## Integrate and deploy

Define the contract key and value schema in `draft.ts`. Open the store once in `main.ts`. Await
`draft.set` before closing the first owner and reopen the same key from an independent scope.

The memory adapter only survives reopening inside the process. Bind a persistent adapter before relying
on restarts. Save a draft, restart the service and read it back with the same contract before rolling out
a schema change.

## Check the behavior

Close the writer before reading through a second owner. The example shares an in-memory store. Test
an actual process restart with persistent storage before promising recovery.
