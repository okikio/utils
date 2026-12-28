---
name: use-utils-runtime
description: Run the same worker code on different hosts with runtime-specific adapters. Use when integrating or debugging @okikio/runtime in TypeScript.
---

# @okikio/runtime

Select a host adapter explicitly. Give both sides a response contract. Validate a value before wrapping it in a reply and transfer only objects the sender can give up.

Install with `npm install @okikio/runtime @okikio/schema`
or `deno add jsr:@okikio/runtime jsr:@okikio/schema`.

## Validate a browser worker reply

Reuse the same protocol on both sides. Keep the browser adapter in the worker entry module. If
the host changes, select the matching adapter there and keep the checked payload.

```ts
import { reply } from '@okikio/runtime/browser/worker';
import { read } from '@okikio/schema/codec';

const value = await read(Echo.response, 'ready');
const outgoing = reply(value);
```

## Run the example

- [Check a browser worker reply before sending it](../check-worker-replies/SKILL.md)

## Look up an API

[Browser worker](references/browser/worker.md) · [Inspect](references/inspect.md) · [All imports](references/imports.md)
