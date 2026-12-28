---
name: trace-note-writes
description: Use @okikio/telemetry to find a note write by request ID. Attach stable fields to a scope and event-specific details to each report.
---

# Follow a saved note by request ID

Attach stable fields to a scope and event-specific details to each report. Use a memory reporter to
inspect the record before adding a collector.

[Package guide](../use-utils-telemetry/SKILL.md) · [Public imports](../use-utils-telemetry/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/telemetry`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/telemetry
deno check main.ts
deno run main.ts
```

## Correlate a saved note with its request

```ts runnable
import * as telemetry from '@okikio/telemetry';
const output = telemetry.memory();
const log = telemetry.create(output, { fields: { request_id: 'request-1' } });
await log.report({ name: 'note.saved' });
console.log(output.records[0]?.name, output.records[0]?.fields.request_id);
```

Expected output

```text output
note.saved request-1
```

## Integrate and deploy

Create the reporter in `main.ts` and pass it to `notes.ts`. Attach the request ID once and await
`log.report` after saving. Use the memory reporter in tests to inspect the event and its context.

Install the production reporter at startup and flush pending output before exit. Save a note in staging
and search for its request ID in the backend. Check that the note text and authorization header stay out
of the event.

## Check the behavior

Check the event name and request ID together. Keep the business outcome available even if the
reporter fails.

## Choose a reporter

- Use the root `create()` and `report()` for explicit events. The application
  returns its business result independently of observation.
- Add the root `buffer()` when you need earlier debug events on failure. Bound
  each key and the total retained keys and records. Discard a finished key
  when its history is no longer useful.
- Use `@okikio/telemetry/progress` for progress snapshots and stages. Keep a
  progress notification separate from the task's completion receipt.
- Use `@okikio/telemetry/logtape` to send events to a logger the application
  already owns. Use `@okikio/telemetry/node` when the application also needs to
  own SDK providers and OTLP export.

For the Node adapter, open a collection with a service name and collector URL.
Pass its sink and context storage to the application's LogTape setup. On
shutdown, finish the application work, reset LogTape, then close the collection.
In Deno, the Node-compatible SDK needs environment access to read its
settings and network access to the collector.
