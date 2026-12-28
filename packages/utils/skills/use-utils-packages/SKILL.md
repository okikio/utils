---
name: use-utils-packages
description: Choose and combine @okikio/utils imports for a TypeScript application. Use when selecting packages, tracing ownership across utilities or adapting focused imports to the umbrella.
---

# Choose an import by the job

Read the guide for the operation you need. The package guides here use umbrella imports.
For offline API details in the npm archive, open the matching bundled skill, for example
`skills/use-utils-schema/references/imports.md`. Its public signatures apply to both import forms.
For a focused installation, replace `@okikio/utils/format/csv` with `@okikio/format/csv`,
and do the same for each dependency. Check the installed version's export map first.
The root exports a list named `packages`. Use `@okikio/utils/all` for the complete namespace view.

Install with `npm install @okikio/utils` or use the JSR command below.

For `resource.define`, import `* as resource` from `@okikio/utils/capability/resource`. Add
`scope` from `@okikio/utils/capability` when the operation also needs checks or effects.

## Run the example

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/utils
deno check main.ts
deno run main.ts
```

## Keep every search tag

```ts runnable
import { parseQuery } from '@okikio/utils/http/request';

const query = parseQuery('?tag=film&tag=music');
console.log(JSON.stringify(query));
```

Both selections survive the round trip.

```text output
{"tag":["film","music"]}
```

For a cross-package example, [report a rejected note](../diagnose-rejected-notes/SKILL.md).
Result gives the caller a decision and Telemetry records a diagnostic event.

## Integrate and deploy

Put query parsing in `search.ts`. Accept a Request in `handler.ts` and return `Response.json` with both
tags. Keep startup in `main.ts`. Follow the package recipes below to add validation, persistence or
diagnostics at the boundary that owns them.

Start with the local parse check. Wire the handler to the Fetch host and send the repeated-tag URL
through the deployed proxy. If one value disappears, compare the URL before and after proxy forwarding.

## Read and check data

- [Validate startup settings before opening a port](references/startup.md) — `env`
- [Turn a repeated form field into typed data](references/form-fields.md) — `input`
- [Read a quoted CSV field by header](references/csv.md) — `format`
- [Decode a stored timestamp and write it back](references/timestamps.md) — `schema`
- [Apply a settings change without mutating the original](references/patches.md) — `collection`
- [Filter observations without losing missing values](references/missing-values.md) — `query`
- [Return a validation failure to the caller](references/rejections.md) — `result`

## Build an API

- [Keep repeated search filters in a Fetch handler](references/filters.md) — `http`
- [Accept a JSON note through a Fetch endpoint](references/json-notes.md) — `server`
- [Apply shared HTTP policy to a Hono route](references/hono-policy.md) — `hono`
- [Check access before reading a photo](references/photo-access.md) — `authz`
- [Compile a parameterized PostgreSQL query](references/postgres.md) — `sql`
- [Follow a saved note by request ID](references/tracing.md) — `telemetry`

## Manage resources and time

- [Convert a retry budget to milliseconds](references/retry-time.md) — `duration`
- [Give a download one deadline](references/deadlines.md) — `context`
- [Close temporary resources after a failed conversion](references/cleanup.md) — `dispose`
- [Reuse a session across requests](references/leases.md) — `pool`
- [Save complete lines in bounded groups](references/line-batches.md) — `streams`
- [Recognize an imported file across attempts](references/file-ids.md) — `hash`

## Run background work

- [Pause a contact import between records](references/pausing.md) — `task`
- [Claim and complete one queued item](references/claims.md) — `scheduler`
- [Supply a store and announce a completed write](references/note-writes.md) — `capability`
- [Save a title through a checked job](references/checked-jobs.md) — `activity`
- [Check a browser worker reply before sending it](references/worker-replies.md) — `runtime`
- [Summarize a report in a separate thread](references/thread.md) — `worker`
- [Reopen a saved draft with a new owner](references/drafts.md) — `storage`
- [Replay an upload from its recorded steps](references/upload.md) — `workflow`
