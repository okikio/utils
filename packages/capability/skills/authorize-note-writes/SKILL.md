---
name: authorize-note-writes
description: Check a write policy and deliver a note event with @okikio/capability. Declare the resource the operation borrows, the requirement a caller must meet and the effect a successful write emits.
---

# Supply a store and announce a completed write

Declare the resource the operation borrows, the requirement a caller must meet and the effect a
successful write emits. Supply implementations at the application boundary.

[Package guide](../use-utils-capability/SKILL.md) · [Public imports](../use-utils-capability/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/capability @okikio/context @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/capability jsr:@okikio/context jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Check a write policy and deliver a note event

```ts runnable
import * as context from '@okikio/context';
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

// The host supplies the concrete store and its cleanup.
const live = resource.handler(Store, ({ ctx }) => {
  const notes = new Map<string, string>();
  ctx.defer(() => notes.clear());
  return notes;
});

await using owner = context.create({ id: 'save-note' });
await using clients = await resource.open(live, { ctx: owner });

// A request supplies the account. Only a successful check allows this write.
const account = { canWrite: true };
const allowWrite = requirement.handler(CanSave, () => account.canWrite);
const requirements = requirement.handlers(allowWrite);

const accepted: string[] = [];
const remember = effect.handler(Saved, (_ctx, occurrence) => {
  accepted.push(occurrence.key);
});
const effects = effect.handlers(remember);

const resources = { collection: clients.collection, allowed: [Store] };
const ctx = capability.scope(owner, { resources, requirements, effects });

// Check permission before changing the store. Declaring a requirement alone
// does not enforce it.
await ctx.check(CanSave);

// First use creates the lazy Map; the collection retains ownership.
const store = await ctx.get(Store);
store.set('note-1', 'Remember the photo');

// This receiver records an occurrence in memory; it does not make the preceding
// write durable.
await ctx.emit(Saved, { id: 'note-1' }, { key: 'save:note-1' });
console.log(store.get('note-1'));
console.log(accepted.join(','));
```

Expected output

```text output
Remember the photo
save:note-1
```

## Use just one part

Start with one rule, then add a recipient only to the path that writes.
The original reader stays unchanged.

```ts
const reader = requirement.add(owner, allowWrite);
await requirement.check(reader, CanSave);

const writer = effect.add(reader, remember);
await effect.emit(writer, Saved, { id: 'note-2' }, { key: 'save:note-2' });
```

Add another effect with `effect.add(writer, notify)` or pass both handlers to
`effect.add(reader, remember, notify)`. You can also spread arrays of handlers
from different modules. Duplicate bindings throw before any callback runs.
Choose one parent so cancellation and cleanup still belong to one operation.
Never copy fields between live contexts. Pass the handlers you want to share.

Build handlers once per owner of their captured data. A handler that closes over
an account belongs to that request. Reuse the definitions across requests.
For several rules or effects, pass the handlers together to `requirement.handlers`
or `effect.handlers`. Supplying a new set replaces the old one. A new
`capability.scope` grants no resource access unless you pass an allowlist.

## Integrate and deploy

Keep `Store`, `CanSave` and `Saved` in `notes.ts`. Bind the live resource and policy in `main.ts`. In
`save.ts`, await `requirement.check` before `ctx.get`, then emit the effect after the write succeeds.

Supply the real store and effect receiver in each service process. Try a read-only account and verify
neither a write nor an event occurs. If an event can be retried after a write, deduplicate by the event
key at the receiver.

## Check the behavior

Try a denied caller and check that neither the store nor the announcement changes. If delivery fails
after a write, reconcile by effect key before retrying.
