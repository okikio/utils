---
name: use-utils-task
description: Pause, resume, or cancel async work and wait for its cleanup. Use when integrating or debugging @okikio/task in TypeScript.
---

# @okikio/task

Place a checkpoint before each unit of work. Await the pause before inspecting progress. A running write may still finish before the next checkpoint.

Install with `npm install @okikio/task`
or `deno add jsr:@okikio/task`.

## Pause a local import

For a plain call, await the function. Add `task.start` when another caller needs pause or
cancellation. Place the checkpoint before each write so a pause has a predictable boundary.

```ts
import * as task from '@okikio/task';

const saved: string[] = [];
await using work = task.start(async (ctx) => {
  for (const name of names) {
    await ctx.checkpoint();
    saved.push(name.trim());
  }
});
await work.pause();
const count = saved.length;
work.resume();
await work.done;
```

## Run the example

- [Pause a contact import between records](../pause-contact-imports/SKILL.md)

## Look up an API

[Task lifecycle and progress](references/overview.md) · [Progress](references/progress.md) · [All imports](references/imports.md)
