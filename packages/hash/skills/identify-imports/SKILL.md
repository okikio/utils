---
name: identify-imports
description: Recognize repeated file imports with @okikio/hash. Hash the exact bytes or text from the source.
---

# Recognize an imported file across attempts

Hash the exact bytes or text from the source. Use the full digest for comparison, a scoped ID for a
logical import and a fresh random ID for each attempt.

[Package guide](../use-utils-hash/SKILL.md) · [Public imports](../use-utils-hash/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/hash`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/hash
deno check main.ts
deno run main.ts
```

## Recognize repeated file imports

```ts runnable
import { id, sha256 } from '@okikio/hash';
import { random } from '@okikio/hash/id';

const source = 'Name\nAda\n';
// Hash the exact UTF-8 content, including newlines, for later integrity
// comparison.
const digest = await sha256(source);
// Derive a compact correlation key separately; retain the full digest for
// integrity checks.
const key = await id('import', ['dataset-42', digest]);
console.log(digest.length, key.startsWith('import-'));
// Content identity repeats; attempt identity is chosen independently for each
// invocation.
const repeated = await id('import', ['dataset-42', digest]);
const attempt = random();
console.log(key === repeated, attempt.length);
```

Expected output

```text output
64 true
true 21
```

## Integrate and deploy

In `identity.ts`, define which bytes count as the input and keep the dataset scope stable. In
`import.ts`, use `sha256` and `id` before opening an import record. Generate the attempt ID for each run.

Keep a unique constraint on the logical import key in the shared database. Send identical bytes twice
through separate workers and check for one import and two attempts. A digest alone cannot authenticate
the sender.

## Check the behavior

Repeat the import, then change a newline. The first two imports should share a key. Changing the
bytes changes the digest. Keep the expected digest in a trusted location.
