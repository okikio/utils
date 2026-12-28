---
name: use-utils-streams
description: Split, batch, and transform Web Streams without buffering the entire input. Use when integrating or debugging @okikio/streams in TypeScript.
---

# @okikio/streams

Chunk boundaries can split a character or a line. Decode lines before grouping them. Await each write to bound pending work and allow the last batch to be smaller.

Install with `npm install @okikio/streams`
or `deno add jsr:@okikio/streams`.

## Save complete lines in groups

Consume `lines` directly for one record at a time. Wrap that iterable with `batch` for bulk
writes. The byte limit protects a single line and the item limit caps each group.

```ts
import { batch, lines } from '@okikio/streams';

const rows = lines(body, { maximumLineBytes: 1024 });
for await (const group of batch(rows, { maximumItems: 20 })) await save(group);
```

## Run the example

- [Save complete lines in bounded groups](../batch-complete-lines/SKILL.md)

## Look up an API

[Text](references/text.md) · [Reader](references/reader.md) · [All imports](references/imports.md)
