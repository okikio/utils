---
name: pause-contact-imports
description: Pause and resume a contact import between writes with @okikio/task. Start a local task and place checkpoints before admitting each record.
---

# Pause a contact import between records

Start a local task and place checkpoints before admitting each record. Pass cancellation into active
I/O. Use a group when several tasks share one concurrency limit.

[Package guide](../use-utils-task/SKILL.md) · [Public imports](../use-utils-task/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/task`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/task
deno check main.ts
deno run main.ts
```

## Pause and resume a contact import between writes

```ts runnable
import * as task from '@okikio/task';

const names = [' Ada ', 'Grace ', ' Linus'];
const saved: string[] = [];
await using work = task.start(async (ctx) => {
  for (const name of names) {
    // Pause takes effect here, before the next record changes application state.
    await ctx.checkpoint();
    saved.push(name.trim());
  }
  return saved;
}, { id: 'contact-import' });
// Wait until the operation reaches a checkpoint; a pause request cannot
// interrupt arbitrary code.
await work.pause();
console.log('Saved while paused:', saved.length);
work.resume();
// done settles after task cleanup, so the owner can use the final result.
console.log((await work.done).join(', '));
```

Expected output

```text output
Saved while paused: 0
Ada, Grace, Linus
```

## Integrate and deploy

In `import.ts`, call `ctx.checkpoint` before committing each contact. Let `main.ts` own the task and wire
controls to `pause` and `resume`. Await `work.done` before reporting the result.

Keep controls and the task in the same process. A pause takes effect at a checkpoint and cannot undo a
write. Pause mid-import, resume and verify every name once. Persist a cursor separately if restarts must
resume work.

## Check the behavior

Pause before admission and verify the destination is empty. Resume, then await done to join cleanup
and obtain the final value. A checkpoint cannot interrupt an in-flight write.
