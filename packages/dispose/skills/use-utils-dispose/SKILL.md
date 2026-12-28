---
name: use-utils-dispose
description: Close resources in reverse order, even when a cleanup step fails. Use when integrating or debugging @okikio/dispose in TypeScript.
---

# @okikio/dispose

Use `using` for synchronous disposal and `await using` for asynchronous disposal. Defer cleanup immediately after acquisition. The last cleanup registered runs first.

Install with `npm install @okikio/dispose`
or `deno add jsr:@okikio/dispose`.

## Release a connection and a temporary file

Use `await using` directly for one async disposable. Register callbacks on a stack when a library
only supplies `close` or `remove`. The last registered cleanup runs first, even on an early
return.

```ts
import { AsyncDisposableStack } from '@okikio/dispose';

await using stack = new AsyncDisposableStack();
stack.defer(() => connection.close());
stack.defer(() => temp.remove());
```

## Run the example

- [Close temporary resources after a failed conversion](../clean-up-conversions/SKILL.md)

## Look up an API

[Disposal stacks and cleanup](references/overview.md) · [Once](references/once.md) · [All imports](references/imports.md)
