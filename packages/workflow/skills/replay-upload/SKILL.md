---
name: replay-upload
description: Replay an interrupted upload without repeating completed steps with @okikio/workflow. Separate the title write from the album update.
---

# Replay an upload from its recorded steps

Separate the title write from the album update. Give the workflow and its steps stable identities
and reuse the same history on replay. Keep external effects inside activities.

[Package guide](../use-utils-workflow/SKILL.md) · [Public imports](../use-utils-workflow/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/activity @okikio/capability @okikio/context @okikio/schema @okikio/workflow`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/activity jsr:@okikio/capability jsr:@okikio/context
deno add jsr:@okikio/schema jsr:@okikio/workflow
deno check main.ts
deno run main.ts
```

## Replay an interrupted upload without repeating completed steps

```ts runnable
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as local from '@okikio/activity/local';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import * as dispatch from '@okikio/workflow/dispatch';
import * as history from '@okikio/workflow/history';
import * as workflow from '@okikio/workflow';
import * as schema from '@okikio/schema';

// Schemas and engine identity describe calls; they do not start the executor.
const TextSchema = schema.string();
const Local = engine.define({ id: 'local' });

// Activities borrow this contract. The collection below owns its live
// implementation.
const Store = resource.define<{
  /** Append a title and return the new application asset ID. */
  save(title: string): Promise<string>;
  /** Append that asset ID to this example's album and return it. */
  addToAlbum(id: string): Promise<string>;
}>({
  id: 'photo.store',
  description: 'Save titles and append photo IDs to an album.',
});

// These arrays are the entire business store; a restart loses them.
const titles: string[] = [];
const album: string[] = [];
const store = resource.handler(Store, () => ({
  /** Simulate the title write so the final array reveals any repeat. */
  async save(title) {
    titles.push(title);
    return `asset-${titles.length}`;
  },
  /** Keep the album write separate so replay must remember both instructions. */
  async addToAlbum(id) {
    album.push(id);
    return id;
  },
}));

// Declare each checked business operation before supplying its implementation.
const SaveTitle = activity.define({
  id: 'photo.save-title',
  version: '1',
  input: schema.string({ minLength: 1 }),
  result: TextSchema,
  placement: engine.require(Local),
  resources: [Store],
});
const AddToAlbum = activity.define({
  id: 'photo.add-to-album',
  version: '1',
  input: TextSchema,
  result: TextSchema,
  placement: engine.require(Local),
  resources: [Store],
});

const saveTitle = activity.handler(SaveTitle, async (ctx) => {
  const photos = await ctx.get(Store);
  return await photos.save(ctx.input.toUpperCase());
});
const addToAlbum = activity.handler(AddToAlbum, async (ctx) => {
  const photos = await ctx.get(Store);
  return await photos.addToAlbum(ctx.input);
});

// The generator requests jobs. It does not perform the array writes itself.
const UploadPhoto = workflow.define({
  id: 'photo.upload',
  version: '1',
  input: TextSchema,
  result: TextSchema,
  activities: [SaveTitle, AddToAlbum],
});
const uploadPhoto = workflow.handler(UploadPhoto, function* (ctx) {
  const id = yield* ctx.trigger(SaveTitle, ctx.input);
  return yield* ctx.trigger(AddToAlbum, id);
});

// Lifetime owners close in reverse order; activities borrow the resource
// collection.
await using parent = context.create({ id: 'photo-parent' });
await using stores = await resource.open(store, { ctx: parent });

// Dispatch retains requests; history retains their recorded answers in this
// process.
await using jobs = dispatch.memory();
await using records = history.memory();
await using scheduler = workflow.scheduler({
  activityDispatch: jobs,
  history: records,
});

// This executor takes pending jobs and runs the local provider.
await using executor = await workflow.executor({
  dispatch: jobs,
  engine: Local,
  hostId: 'photo-host',
  capacity: 1,
  provider: local.create({
    engine: Local,
    implementations: [saveTitle, addToAlbum],
    resources: stores.collection,
  }),
});

// Both passes use the same run identity and history, so the second reuses
// completed instructions.
for (const pass of ['first run', 'replay']) {
  await using run = await workflow.context({
    definition: UploadPhoto,
    runId: 'photo-upload-1',
    input: 'summer trip',
    ctx: parent,
  });
  console.log(
    pass,
    await workflow.run({ ctx: run, implementation: uploadPhoto, scheduler }),
  );
}
console.log('Saved titles:', titles.join(','));
console.log('Album entries:', album.join(','));
```

Expected output

```text output
first run asset-1
replay asset-1
Saved titles: SUMMER TRIP
Album entries: asset-1
```

## Integrate and deploy

Keep activity definitions in `contracts.ts`, storage effects in `activities.ts` and step order in
`upload.ts`. In `main.ts` open the resource, bind the scheduler and supply history when calling
`workflow.run`.

Use durable history and idempotent writes before distributing work. Deploy compatible workers before
submitting a new workflow version. Interrupt an upload between saves, replay its history and verify that
the same photo appears once.

## Check the behavior

Run the same request twice and compare the saved titles and album entries. A crash between a write
and recording its receipt can repeat the call. Deduplicate writes at their destination.
