---
name: use-utils-schema
description: Validate and transform incoming data before your application uses it. Use when integrating or debugging @okikio/schema in TypeScript.
---

# @okikio/schema

Use a schema when the shape stays the same. Use a codec when the application and wire values differ. Check both directions before committing to a database or API format.

Install with `npm install @okikio/schema`
or `deno add jsr:@okikio/schema`.

## Round-trip a stored date

Use `schema.parse` for a value already in its application representation. Use `codec.read` and
`codec.write` at a boundary where storage and application types differ.

```ts
import * as codec from '@okikio/schema/codec';
import { DateSchema } from '@okikio/schema/time';

const date = await codec.read(DateSchema, '2026-01-01T00:00:00.000Z');
const wire = await codec.write(DateSchema, date);
```

## Choose a task

- [Decode a stored timestamp and write it back](../round-trip-timestamps/SKILL.md)
- [Validate an invoice ID](../validate-data-with-okikio-utils/SKILL.md)

## Look up an API

[Reading and writing values](references/codec/read-write.md) · [Time](references/time.md) · [All imports](references/imports.md)
