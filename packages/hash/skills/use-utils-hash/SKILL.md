---
name: use-utils-hash
description: Hash data, authenticate messages, and derive stable IDs across runtimes. Use when integrating or debugging @okikio/hash in TypeScript.
---

# @okikio/hash

Hash the exact bytes whose identity matters. Scope a repeatable identifier to the dataset. A random request ID tracks an attempt and cannot deduplicate a retry.

Install with `npm install @okikio/hash`
or `deno add jsr:@okikio/hash`.

## Recognize the same import

Use `sha256` alone when identical bytes mean the same file. Add the dataset ID with `id` when two
datasets should track separate imports of those bytes.

```ts
import { id, sha256 } from '@okikio/hash';

const digest = await sha256(bytes);
const key = await id('import', [datasetId, digest]);
```

## Run the example

- [Recognize an imported file across attempts](../identify-imports/SKILL.md)

## Look up an API

[SHA-2](references/sha2.md) · [ID](references/id.md) · [All imports](references/imports.md)
