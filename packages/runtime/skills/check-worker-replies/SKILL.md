---
name: check-worker-replies
description: Validate a browser worker response before transfer with @okikio/runtime. Choose an adapter for the actual host.
---

# Check a browser worker reply before sending it

Choose an adapter for the actual host. The root Host type describes a runtime. The browser worker
module pairs request and response contracts and prepares a reply with its transfer list.

[Package guide](../use-utils-runtime/SKILL.md) · [Public imports](../use-utils-runtime/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/runtime @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/runtime jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Validate a browser worker response before transfer

```ts runnable
import { protocol, reply } from '@okikio/runtime/browser/worker';
import * as schema from '@okikio/schema';
import { read } from '@okikio/schema/codec';
// Describe the data crossing the worker boundary without starting a worker.
const Echo = protocol({ request: schema.string(), response: schema.string() });
// Validate the response first, then package it with its explicit transfer list.
const outgoing = reply(await read(Echo.response, 'ready'));
console.log(outgoing.response);
console.log(outgoing.transfer.length);
```

Expected output

```text output
ready
0
```

## Integrate and deploy

Put `Echo` in `protocol.ts` and import it from both the page and `worker.ts`. Validate the response with
`read` before calling `reply`. The example exercises the response path without launching a browser.

Build the worker as a separate module entry and reference its emitted URL from the page. Deploy both
files together. Verify the browser loads the worker and that a malformed response is rejected before the
UI updates.

## Check the behavior

Inspect the validated response and the number of transfers. Preparing a reply starts no worker. Use
the matching host factory when opening a real thread.
