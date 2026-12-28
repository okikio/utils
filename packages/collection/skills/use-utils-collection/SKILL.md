---
name: use-utils-collection
description: Look up named definitions and safely copy, patch, or compare records. Use when integrating or debugging @okikio/collection in TypeScript.
---

# @okikio/collection

Use a catalog for named entries. For editable JSON, cap the input size, take a copy and keep the revision that produced it. Only apply a patch to that revision.

Install with `npm install @okikio/collection`
or `deno add jsr:@okikio/collection`.

## Review a settings change

Use `json.copy` alone for a detached snapshot. If you also need a change list, keep that snapshot
as the base for both `change.diff` and `change.patch`. A newer base can change what an edit
means.

```ts
import * as change from '@okikio/collection/record/change';
import * as json from '@okikio/collection/record/json';

const base = json.copy(settings, budget);
const patch = change.diff(base, edited, budget);
const next = change.patch(base, patch, budget);
```

## Run the example

- [Apply a settings change without mutating the original](../patch-settings/SKILL.md)

## Look up an API

[Record JSON](references/record/json.md) · [Record change](references/record/change.md) · [All imports](references/imports.md)
