---
name: round-trip-timestamps
description: Read a timestamp as a Date and encode it for storage with @okikio/schema. Check both directions of a date codec before storing timestamps.
---

# Decode a stored timestamp and write it back

Check both directions of a date codec before storing timestamps. Branch on issues before using the value. A codec adds an
explicit return path from the application value to its external representation.

[Package guide](../use-utils-schema/SKILL.md) · [Public imports](../use-utils-schema/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Read a timestamp as a Date and encode it for storage

```ts runnable
import * as codec from '@okikio/schema/codec';
import { DateSchema } from '@okikio/schema/time';

// The stored text cannot call Date methods until the decoder converts it.
const timestamp = '2026-01-01T00:00:00.000Z';
console.log(timestamp);
const date = await codec.read(DateSchema, timestamp);
console.log(date instanceof Date, date.getUTCFullYear());

// The authored encoder converts the Date back to the saved representation.
console.log(await codec.write(DateSchema, date));
```

Expected output

```text output
2026-01-01T00:00:00.000Z
true 2026
2026-01-01T00:00:00.000Z
```

## Integrate and deploy

Keep the timestamp codec in `timestamp.ts`. Call `codec.read` at the storage boundary and pass the
decoded Date into application code. Call `codec.write` in the repository before saving.

Deploy a reader that understands existing stored values before changing the writer. Round-trip an old
record in staging and reject an invalid timestamp before it reaches date arithmetic.

## Check the behavior

DateSchema reads text into a Date. Check both directions and try a malformed timestamp. For a custom
transform supply both schemas to codec.define. A one-way validator cannot infer the inverse.
