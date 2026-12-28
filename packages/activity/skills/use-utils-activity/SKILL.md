---
name: use-utils-activity
description: Define background jobs with validated inputs and outputs for local, worker, or HTTP execution. Use when integrating or debugging @okikio/activity in TypeScript.
---

# @okikio/activity

Define the input and result in a module both hosts can import. Bind the actual write with `activity.handler` in the host. A rejected input should never reach the store.

Install with `npm install @okikio/activity`
or `deno add jsr:@okikio/activity`.

## Run a checked write

For one local call, pass the live binding to `activity.invoke`. To queue it, submit the
definition and install the handler in the worker. Use the returned reference to check the job
across attempts.

A `local.create` provider can run handlers without a resource collection.
For a job that needs a client, pass `resources: clients.collection` after
opening the bindings with `resource.open`. Keep that collection alive until
the provider finishes its last call.

```ts
import * as activity from '@okikio/activity';

const save = activity.handler(SaveTitle, async (ctx) => {
  const store = await ctx.get(Store);
  const label = ctx.input.title.trim().toUpperCase();
  return { id: await store.save(label), label };
});

const receipt = await activity.invoke(save, input, {
  resources: stores.collection,
});
```

## Run the example

- [Save a title through a checked job](../invoke-checked-jobs/SKILL.md)

## Look up an API

[Definition and invocation](references/invoke.md) · [Activity contracts](references/contracts.md) · [All imports](references/imports.md)
