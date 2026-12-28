---
name: clean-up-conversions
description: Release temporary files and connections after a failed conversion with @okikio/dispose. Register each cleanup immediately after acquisition.
---

# Close temporary resources after a failed conversion

Register each cleanup immediately after acquisition. Use an async stack when any close operation
returns a promise. Register dependent resources last so they close first.

[Package guide](../use-utils-dispose/SKILL.md) · [Public imports](../use-utils-dispose/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/dispose`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/dispose
deno check main.ts
deno run main.ts
```

## Release temporary files and connections after a failed conversion

```ts runnable
import { AsyncDisposableStack } from '@okikio/dispose';
const closed: string[] = [];
try {
  await using stack = new AsyncDisposableStack();
  // Register each cleanup when its resource is acquired. Later cleanup runs
  // first.
  stack.defer(() => {
    closed.push('connection');
  });
  stack.defer(() => {
    closed.push('temporary file');
  });
  // Leaving this scope awaits both cleanups before the catch block runs.
  throw new Error('Conversion failed');
} catch (error) {
  console.log(error instanceof Error ? error.message : String(error));
}
console.log(closed.join(', '));
```

Expected output

```text output
Conversion failed
temporary file, connection
```

## Integrate and deploy

In `convert.ts`, register cleanup with `stack.defer` immediately after each successful acquisition. Keep
dependent resources in the same scope so callbacks run in reverse order. Let `main.ts` report the failure
after disposal.

Run this in the process that opens the handles. Test a failed conversion and a failed open separately.
Verify each acquired handle closes once and leave enough shutdown time for asynchronous callbacks.

## Check the behavior

Force the conversion to throw. Confirm the temporary file closes before the connection. If cleanup
also fails, inspect the suppressed error chain before reporting the cause.
