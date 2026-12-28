---
name: batch-complete-lines
description: Save complete lines in bounded batches with @okikio/streams. Decode bytes into lines before batching.
---

# Save complete lines in bounded groups

Decode bytes into lines before batching. Consume one batch at a time and await the write before
requesting another. Bound individual lines as well when record size is untrusted.

[Package guide](../use-utils-streams/SKILL.md) · [Public imports](../use-utils-streams/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/streams`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/streams
deno check main.ts
deno run main.ts
```

## Save complete lines in bounded batches

```ts runnable
import { batch, lines } from '@okikio/streams';

const response = new Response('Ada\nLin\nGrace\n');
if (response.body === null) throw new Error('Missing response body.');
const saved: string[][] = [];
for await (
  const group of batch(lines(response.body, { maximumLineBytes: 64 }), {
    maximumItems: 2,
  })
) {
  saved.push([...group]);
}
console.log(JSON.stringify(saved));
```

Expected output

```text output
[["Ada","Lin"],["Grace"]]
```

## Integrate and deploy

Put `lines` and `batch` in `import.ts` and accept a readable body from `main.ts`. Replace the array push
with an awaited database write per group so a slow destination limits further reads.

Run on a host that passes streaming bodies through. Check a line split across chunks and a final partial
batch through the real proxy. Enforce a maximum input or line size separately from the batch count.

## Check the behavior

Try three lines with a batch size of two. The last group must contain one line. Test a split
character across input chunks and release the reader on early exit.
