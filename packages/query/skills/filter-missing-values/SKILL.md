---
name: filter-missing-values
description: Distinguish absent fields from explicit false values with @okikio/query. Use selection for a predicate over a record and define for a request with sorting or pagination.
---

# Filter observations without losing missing values

Use selection for a predicate over a record and define for a request with sorting or pagination.
Declare fields, schemas and operators before accepting input.

[Package guide](../use-utils-query/SKILL.md) · [Public imports](../use-utils-query/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/query @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/query jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Distinguish absent fields from explicit false values

```ts runnable
import * as query from '@okikio/query';
import * as schema from '@okikio/schema';

const Requests = query.selection({
  fields: { success: query.field(schema.boolean()) },
  filters: { success: [query.eq, query.exists, query.isMissing] },
});

const pending = await Requests.create({
  filter: Requests.condition('success', 'isMissing'),
});
console.log(await query.evaluate(Requests, pending, {}));
console.log(await Requests.evaluate(pending, { success: false }));

const unsuccessful = await Requests.create({
  filter: query.not(Requests.condition('success', 'eq', true)),
});
console.log(await Requests.evaluate(unsuccessful, {}));
```

Expected output

```text output
true
false
unknown
```

## Integrate and deploy

Define `Requests` once in `filters.ts`. In `search.ts`, use `Requests.create` to check a filter before
evaluating it against records. Keep missing fields distinct from explicit false values.

Share the field definitions across the UI and API. Treat client filters as untrusted and validate them
again on the server. Check the same filter against an absent field and a false field after each schema
change.

## Check the behavior

Compare a missing property with an explicit false value. Only true includes the record. The provider
still has to apply trusted tenant and access restrictions.
