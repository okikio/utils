---
name: limit-download-time
description: Cancel a download at its deadline with @okikio/context. Create a parent for the request and a child for the download.
---

# Give a download one deadline

Create a parent for the request and a child for the download. Pass the child's signal to the
operation and keep the child alive through body consumption.

[Package guide](../use-utils-context/SKILL.md) · [Public imports](../use-utils-context/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/context @okikio/duration`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/context jsr:@okikio/duration
deno check main.ts
deno run main.ts
```

## Cancel a download at its deadline

```ts runnable
import * as context from '@okikio/context';
import { sec } from '@okikio/duration';

await using request = context.create({ id: 'profile' });
// The child gets the shorter deadline; disposing it will not cancel the parent
// request.
await using download = context.timeout(request, sec(2));
// Passing the signal lets the I/O observe cancellation. Creating a context
// alone cannot stop fetch.
const response = await fetch('data:text/plain,Ada', {
  signal: download.signal,
});
if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);
const name = await response.text();
console.log(name);
```

Expected output

```text output
Ada
```

## Integrate and deploy

In `request.ts` create the owner for one request. Pass it to `profile.ts`, where `context.timeout` bounds
the download. Forward the child's signal to both the network call and any retry loop.

Replace the data URL with the service endpoint and allow network access only to that host. Delay a
staging response past two seconds. Verify the fetch stops and the request scope closes before retrying.

## Check the behavior

Cancel while waiting for the body and check that cleanup finishes. A deadline can only stop work
that observes cancellation. Use a state reader when observers need the latest value.
