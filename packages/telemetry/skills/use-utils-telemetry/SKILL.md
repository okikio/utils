---
name: use-utils-telemetry
description: Correlate logs, progress, and traces to see what happened during an operation. Use when integrating or debugging @okikio/telemetry in TypeScript.
---

# @okikio/telemetry

Choose a reporter in the host. Attach a request ID once and report an event only after the operation succeeds. Leave note contents out of the event.

Install with `npm install @okikio/telemetry`
or `deno add jsr:@okikio/telemetry`.

## Trace a saved note

For one destination, pass a callback to `telemetry.create`. Use a reporter object when the
destination also needs `flush`. Use `telemetry.fanout` to send the same event to multiple
reporters.

```ts
import * as telemetry from '@okikio/telemetry';

const log = telemetry.create((event) => console.log(event.name), {
  fields: { request_id: id },
});
await log.report({ name: 'note.saved' });
```

## Run the example

- [Follow a saved note by request ID](../trace-note-writes/SKILL.md)
- [Instrument a call](references/instrument.md)

## Look up an API

[Events](references/events.md) · [Lifecycle](references/lifecycle.md) · [All imports](references/imports.md)
