---
name: summarize-in-thread
description: Run a report in a separate worker thread with @okikio/worker. Use matching request and response schemas on both sides.
---

# Summarize a report in a separate thread

Use matching request and response schemas on both sides. For a single report,
`worker.request` owns the thread and closes it even if the request fails.

[Package guide](../use-utils-worker/SKILL.md) · [Public imports](../use-utils-worker/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/context @okikio/schema @okikio/worker`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts` and `thread.ts` in the same folder. Run from that directory.

```sh
deno add jsr:@okikio/context jsr:@okikio/schema jsr:@okikio/worker
deno check main.ts
deno run --allow-read main.ts
```

## Run a report in a separate worker thread

`main.ts`

```ts runnable=main.ts
import * as context from '@okikio/context';
import * as worker from '@okikio/worker/thread';
import * as schema from '@okikio/schema';
await using ctx = context.create({ id: 'thread-owner' });
const options = {
  module: new URL('./thread.ts', import.meta.url),
  protocol: worker.protocol({
    request: schema.object({ title: schema.string(), text: schema.string() }),
    response: schema.object({
      title: schema.string(),
      words: schema.number({ integer: true, minimum: 0 }),
      paragraphs: schema.number({ integer: true, minimum: 0 }),
      characters: schema.number({ integer: true, minimum: 0 }),
    }),
  }),
};
// A single report needs one thread. Wait for the reply and shutdown.
const summary = await worker.request(ctx, options, {
  title: 'Family photo notes',
  text: 'Ada keeps the family photo.\n\nLin records its date.',
});
console.log(
  `${summary.title}: ${summary.words} words in ${summary.paragraphs} paragraphs`,
);
console.log(`${summary.characters} characters`);
```

Expected output

```text output
Family photo notes: 9 words in 2 paragraphs
50 characters
```

`thread.ts`

```ts support=thread.ts
import * as worker from '@okikio/worker/thread';
import * as schema from '@okikio/schema';
worker.serve({
  protocol: worker.protocol({
    request: schema.object({ title: schema.string(), text: schema.string() }),
    response: schema.object({
      title: schema.string(),
      words: schema.number({ integer: true, minimum: 0 }),
      paragraphs: schema.number({ integer: true, minimum: 0 }),
      characters: schema.number({ integer: true, minimum: 0 }),
    }),
  }),
  run(request) {
    const text = request.text.trim();
    return {
      title: request.title,
      words: text.match(/\S+/gu)?.length ?? 0,
      paragraphs: text.length === 0 ? 0 : text.split(/\n\s*\n/u).length,
      characters: request.text.length,
    };
  },
});
```

## Integrate and deploy

Keep `main.ts` and `thread.ts` beside each other for the first run. When the protocol grows, move the
request and reply schemas to `protocol.ts` and import them on both sides. For repeated reports,
open one thread with `await using thread = worker.open(owner, options)` and pass each caller's
context to `thread.request(ctx, report)`.

Ship the worker entry with the main module. Preserve the URL relative to `import.meta.url` or have the
bundler emit a worker URL. Run the packaged program from a different directory and check the word count
before deploying.

## Check the behavior

Try a malformed reply and a cancelled request. Join shutdown before the parent exits. After a lost
response, reconcile external writes before resending them.
