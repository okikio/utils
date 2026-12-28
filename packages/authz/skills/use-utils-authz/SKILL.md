---
name: use-utils-authz
description: Check access to resources and features with permissions, roles, and entitlements. Use when integrating or debugging @okikio/authz in TypeScript.
---

# @okikio/authz

Use a permission for one action on a target. Attach the current grants to the request context. Check the decision inside the download handler before opening a file.

Install with `npm install @okikio/authz`
or `deno add jsr:@okikio/authz`.

## Protect one photo

Use `permission.handler` for a single validated target. For a policy that decides several targets
together, give `permission.scope` a checker with a batch limit. Keep the actor on the request.

```ts
import * as permission from '@okikio/authz/permission';

const canRead = permission.handler(Read, (_ctx, photo) => grants.has(photo.id));
const ctx = permission.scope(owner, canRead);
if (!await permission.check(ctx, Read, { id })) {
  return new Response('Forbidden', { status: 403 });
}
```

## Run the example

- [Check access before reading a photo](../guard-photo-access/SKILL.md)

## Look up an API

[Permission definitions](references/permission/define.md) · [Checks and errors](references/permission/errors.md) · [All imports](references/imports.md)
