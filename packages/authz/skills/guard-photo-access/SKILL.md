---
name: guard-photo-access
description: Decide whether a user can download an asset with @okikio/authz. Define a permission for the operation and bind it to the requested resource.
---

# Check access before reading a photo

Define a permission for the operation and bind it to the requested resource. Use roles to group
grants and entitlements for plan features. Resolve the actor from the authenticated request.

[Package guide](../use-utils-authz/SKILL.md) · [Public imports](../use-utils-authz/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/authz @okikio/context @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/authz jsr:@okikio/context jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Decide whether a user can download an asset

```ts runnable
import * as context from '@okikio/context';
import * as permission from '@okikio/authz/permission';
import * as schema from '@okikio/schema';

// Declare the action and the shape of the picture it applies to.
const TargetSchema = schema.object({ id: schema.string() });
const Read = permission.define({ id: 'asset.read', target: TargetSchema });

// These grants represent one authenticated actor's trusted policy data.
const grants = new Set(['photo-1']);

await using owner = context.create({ id: 'asset-download' });
const canRead = permission.handler(Read, (_ctx, photo) => grants.has(photo.id));
const ctx = permission.scope(owner, canRead);

/** Check the target before returning its contents; denial must not enter the read path. */
async function download(id: string): Promise<Response> {
  if (!await permission.check(ctx, Read, { id })) {
    return new Response('Forbidden', { status: 403 });
  }
  return new Response(`Contents of ${id}`);
}
// Exercise both branches without starting a web server.
const allowed = await download('photo-1');
const denied = await download('photo-2');
console.log(allowed.status, await allowed.text());
console.log(denied.status, await denied.text());
```

Expected output

```text output
200 Contents of photo-1
403 Forbidden
```

## Integrate and deploy

Export `Read` and `TargetSchema` from `permissions.ts`. In `download.ts`, bind the authenticated caller
with `permission.scope` for each request. Check the exact photo ID before opening its bytes.

Install the grant lookup in the server. Keep the example set in tests. Request the same URL with two
accounts and confirm the denied request returns 403 without a storage read. If lookup fails, stop the
download.

## Check the behavior

Run the same read with two actors. Return a denial before reading protected content. Keep the
explanation for trusted diagnostics.
