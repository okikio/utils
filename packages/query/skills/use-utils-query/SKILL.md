---
name: use-utils-query
description: Validate filters, sorting, and pagination before querying your data. Use when integrating or debugging @okikio/query in TypeScript.
---

# @okikio/query

Declare the permitted fields and operators before accepting a filter. Use `isMissing` for absence. Negating equality on an absent value can still yield `unknown`.

Install with `npm install @okikio/query @okikio/schema`
or `deno add jsr:@okikio/query jsr:@okikio/schema`.

## Filter records with a missing field

For a filter without paging, create the selection once and evaluate it against each row. Test a
missing field and an explicit `false` separately. A truthiness check would accidentally combine
the two.

```ts
import * as query from '@okikio/query';
import * as schema from '@okikio/schema';

const Requests = query.selection({
  fields: { success: query.field(schema.boolean()) },
  filters: { success: [query.isMissing] },
});
const pending = await Requests.create({
  filter: Requests.condition('success', 'isMissing'),
});
const matches = await Requests.evaluate(pending, {});
```

## Run the example

- [Filter observations without losing missing values](../filter-missing-values/SKILL.md)

## Look up an API

[Fields and filters](references/filters.md) · [Building and evaluating selections](references/selection/evaluate.md) · [All imports](references/imports.md)
