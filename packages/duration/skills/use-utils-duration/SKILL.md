---
name: use-utils-duration
description: Create and convert Temporal durations for timers, deadlines, and calendar math. Use when integrating or debugging @okikio/duration in TypeScript.
---

# @okikio/duration

Keep the unit explicit while composing a duration. Convert at the timer boundary. Calendar months need a date and zone before they have an elapsed length.

Install with `npm install @okikio/duration`
or `deno add jsr:@okikio/duration`.

## Pass a retry delay to a timer

Keep `sec(2.5)` intact for Utils calls that take durations. Call `elapsed` only at a boundary
that expects milliseconds. A calendar month needs a reference date before it has a length in
milliseconds.

```ts
import { elapsed, sec } from '@okikio/duration';

const delay = sec(2.5);
const milliseconds = elapsed(delay);
```

## Run the example

- [Convert a retry budget to milliseconds](../convert-retry-budgets/SKILL.md)

## Look up an API

[Time units and constructors](references/constructors.md) · [Conversion and instants](references/instants.md) · [All imports](references/imports.md)
