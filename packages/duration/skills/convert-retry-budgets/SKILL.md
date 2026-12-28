---
name: convert-retry-budgets
description: Convert a retry delay to milliseconds with @okikio/duration. Construct a duration with the unit used by the caller.
---

# Convert a retry budget to milliseconds

Construct a duration with the unit used by the caller. Convert to an elapsed count at the timer
boundary. Keep calendar arithmetic relative to a date when months or daylight changes matter.

[Package guide](../use-utils-duration/SKILL.md) · [Public imports](../use-utils-duration/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/duration`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/duration
deno check main.ts
deno run main.ts
```

## Convert a retry delay to milliseconds

```ts runnable
import { elapsed, sec } from '@okikio/duration';
// Keep the authored unit until a timer or another consumer needs a numeric count.
const readBudget = sec(2.5);
console.log(readBudget.toString());
// elapsed() returns milliseconds by default; it does not start a timer.
console.log(elapsed(readBudget));
```

Expected output

```text output
PT2.5S
2500
```

## Integrate and deploy

Define `readBudget` in `policy.ts`. Pass the duration through your application and call `elapsed` only in
`timer.ts` where a timer expects milliseconds. Keep calendar deadlines separate from elapsed intervals.

Run the example on each target runtime before shipping. A 2.5 second budget must reach the timer as 2500.
If the runtime lacks Temporal, load the duration polyfill once in the executable before initializing
policy.

## Check the behavior

Check the fractional second in both representations. A timer receiving 2.5 instead of 2500 would
fire a thousand times too early.
