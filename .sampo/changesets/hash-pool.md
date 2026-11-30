---
'npm/@okikio/hash': minor
'npm/@okikio/utils': minor
---

The worker-pool entry of each hash family is now `/pool` instead of `/shared`. The name says what the entry gives you:
a pool of workers, each with the family's WebAssembly module. Change the import path; the API is the same.

```ts ignore
// before: import { open } from '@okikio/hash/blake/shared';
import * as context from '@okikio/context';
import { open } from '@okikio/hash/blake/pool';

await using ctx = context.create({ id: 'hashes' });
await using pool = open(ctx, { workers: 4 });
const digests = await pool.many(ctx, 'blake3', ['a', 'b', 'c']);
```

`@okikio/utils/hash/<family>/pool` replaces `@okikio/utils/hash/<family>/shared` in the same way. The other subpaths
do not change. Inside the package, each family's files now sit in one folder (`blake/mod.ts`, `blake/wasm.ts`,
`blake/pool.ts`, and so on), and the Rust source of the WebAssembly modules is in `packages/hash/rust/`. The module
bytes are unchanged.
