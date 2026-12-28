---
name: use-utils-capability
description: Supply clients, check permissions and deliver effects for one operation. Use when integrating or debugging @okikio/capability in TypeScript.
---

# @okikio/capability

A resource supplies a value, a requirement checks access and an effect reports an outcome.
Use `requirement.add` for one rule or `effect.add` for delivery. Attach resource access
after choosing the checks so the client sees the caller's rules.

Install with `npm install @okikio/capability @okikio/schema`
or `deno add jsr:@okikio/capability jsr:@okikio/schema`.

## Check a write inside a scoped request

```ts
import * as capability from '@okikio/capability';
import * as effect from '@okikio/capability/effect';
import * as requirement from '@okikio/capability/requirement';
import * as resource from '@okikio/capability/resource';
import * as schema from '@okikio/schema';

const Store = resource.define<Map<string, string>>({
  id: 'notes',
  description: 'Saved notes.',
});
const CanSave = requirement.define({
  family: 'notes',
  action: 'save',
  definition: Store,
});
const Saved = effect.define({
  id: 'note.saved',
  value: schema.object({ id: schema.string() }),
});

const allowWrite = requirement.handler(CanSave, () => account.canWrite);
const remember = effect.handler(Saved, recordSave);
const reader = requirement.add(owner, allowWrite);
const writer = effect.add(reader, remember);
const ctx = capability.scope(writer, {
  resources: { collection: clients.collection, allowed: [Store] },
});
await ctx.check(CanSave);
const store = await ctx.get(Store);
store.set(id, text);
await ctx.emit(Saved, { id }, { key: writeId });
```

Pass several handlers to `effect.add(reader, remember, notify)` to combine modules.
The reader stays unchanged. Choose one parent context to own cancellation and cleanup.

If the app owns the client, use `resource.borrow(Store, client)`. If this operation
owns it, use `resource.handler(Store, create)`. Pass either binding to `resource.open`.

## Choose a task

- [Supply a store and announce a completed write](../authorize-note-writes/SKILL.md)
- [Report usage with missing attributes](../report-measured-usage/SKILL.md)
- [Share one store across workflow activities](../manage-workflow-resources/SKILL.md)
- [Emit a declared effect](references/effect/emit.md)

## Look up an API

[Opening and inspecting resources](references/resource/open.md) · [Declaring and checking requirements](references/requirement/check.md) · [All imports](references/imports.md)
