---
name: patch-settings
description: Use @okikio/collection to copy settings, compute a JSON patch and apply it without changing the original revision.
---

# Apply a settings change without mutating the original

Choose a catalog for named definitions. For settings, check the JSON budget before comparing
records. Apply the change to the same starting value used to compute it.

[Package guide](../use-utils-collection/SKILL.md) · [Public imports](../use-utils-collection/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/collection`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/collection
deno check main.ts
deno run main.ts
```

## Apply edits to an existing settings snapshot

```ts runnable
import * as change from '@okikio/collection/record/change';
import * as json from '@okikio/collection/record/json';

const budget = { maximumNodes: 1000, maximumStringCodeUnits: 10_000 };
const before = json.copy({ title: 'Draft', tags: ['review'] }, budget);
const after = { title: 'Published', tags: [] };
const changes = change.diff(before, after, budget);
const updated = change.patch(before, changes, budget);
console.log(JSON.stringify(updated));
console.log(change.equal(updated, after));
```

Expected output

```text output
{"title":"Published","tags":[]}
true
```

## Integrate and deploy

Put the copy budget and a function that calls `change.diff` in `settings.ts`. Keep the last
acknowledged copy in the editor. Send the changes with the revision of that copy.

Check the revision and budget again in the save route before applying `patch`. Reject a stale base and
reload the settings. Test two tabs editing the same draft so an older patch cannot overwrite a newer
save.

## Check the behavior

Compare the patched value with the target and check that the source still contains the old title.
Validate business rules separately before saving.
