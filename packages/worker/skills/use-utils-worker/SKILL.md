---
name: use-utils-worker
description: Run work in threads or subprocesses with typed requests, replies, and shutdown. Use when integrating or debugging @okikio/worker in TypeScript.
---

# @okikio/worker

Choose a thread for an isolated module or a process for an external program. Share the request and reply schema, keep the host alive for the call and close the worker on exit.

Install with `npm install @okikio/worker`
or `deno add jsr:@okikio/worker`.

## Send a single report to a thread

Import `* as worker` from `@okikio/worker/thread`. Use `worker.request` for one call. It closes
its thread on success or failure. For several calls, use
`await using thread = worker.open(ctx, options)` and reuse `thread.request(ctx, report)`.

```ts
import * as worker from '@okikio/worker/thread';

const summary = await worker.request(ctx, {
  module: new URL('./thread.ts', import.meta.url),
  protocol,
}, report);
```

## Run the example

- [Summarize a report in a separate thread](../summarize-in-thread/SKILL.md)

## Look up an API

[Opening and serving threads](references/thread/serve.md) · [Protocol](references/protocol.md) · [All imports](references/imports.md)
