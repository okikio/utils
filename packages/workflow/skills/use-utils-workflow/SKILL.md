---
name: use-utils-workflow
description: Resume interrupted jobs from recorded steps. Use when integrating or debugging @okikio/workflow in TypeScript.
---

# @okikio/workflow

Define the workflow and activities separately. Yield requests from the generator, keep external writes in the activities and reopen the same history on retry. Durable history still needs idempotent destinations.

Install with `npm install @okikio/workflow`
or `deno add jsr:@okikio/workflow`.

For a release check, record the original implementation with `testing.run` and run
`replay.check` with `controls: 'verify'` against the candidate. Format 2 checks order inside
each branch and compares the encoded result. Re-record format 1 fixtures with the original code.

For a small crawl, use `workflow.map(batch, read, { key: String, concurrency: 2 })` on unique page
names. Return discovered links in each activity receipt so replay can rebuild the next batch without
reading the site again. Worker capacity limits local attempts. Release external capacity only after
the reader stops. Keep an unbounded frontier outside history and claim a bounded batch at a time.

## Order the upload steps

Use `activity.handler` for the write. Use `workflow.handler` to coordinate several steps when a
retry needs to resume. Keep only step inputs and results in history.

```ts
import * as workflow from '@okikio/workflow';

const upload = workflow.handler(UploadPhoto, function* (ctx) {
  const id = yield* ctx.trigger(SaveTitle, ctx.input);
  return yield* ctx.trigger(AddToAlbum, id);
});
```

## Queue a job with a database write

Use `const jobs = store.jobs(policy)` on a PostgreSQL workflow store.
`await jobs.submit(Job, input, options)` queues a job alone. To save a row
and queue work using its ID, give the store a stable key before it starts.

```ts
const request = { scope: accountId, key: `upload:${uploadId}`, input };
const result = await jobs.transaction(
  request,
  async ({ tx, submit, input }) => {
    const receipt = await receipts.save(tx, input);
    const job = await submit(ReadReceipt, { receiptId: receipt.id });
    return { receiptId: receipt.id, job };
  },
);
```

Handle failure outside `jobs.transaction`. The store rolls back rejected work.
After a lost reply, retry with the same scope, operation key and input. While the
run is retained the store returns its saved result without repeating the write.
Keep a different key for each operation and version. If a plain submission
already used this job key, the transaction rejects with `admission_conflict`.

The transaction resolves once the receipt and job are saved, even if the worker
is offline. Return `result` now if the upload only needs acknowledgement.
For a progress screen, use `jobs.watch(result.job, { signal })`. It can complete
without reports. For the extracted data, use `await jobs.wait(ReadReceipt, result.job, { signal })`
directly, even on a later request. Stopping observation leaves the job running. Only wrap the transaction promise in
`Observable.from(pending)` if a stream needs its single answer or error.
Keep yields in the worker so a slow subscriber cannot hold a database lock.

Use `jobs.in(tx).submit(Job, input, options)` only inside an existing
`postgres.begin` callback on the same pool.
[Client and worker setup](references/serving.md)

When starting `workflow.serve`, pass just the handlers this worker runs.
Omit `workflows` for activities alone. Omit `resources` when no local handler
needs a client. A missing declared resource stops startup. By default the
worker has one slot each for activities, workflow steps, finalizers and control.
Set `capacity` to change the limits.

## Run the example

- [Replay an upload from its recorded steps](../replay-upload/SKILL.md)

## Look up an API

[Steps and event waits](references/steps.md) · [History and replay](references/recording.md) · [All imports](references/imports.md)

PostgreSQL workers resume automatically with one parked root per activation slot.
Compare retained memory with `resume: 'replay'` in `workflow.serve`. Test a cold
restart too. The worker can evict any generator, so never depend on its local state surviving.

Use `yield* workflow.step(Title, url, { key: 'home' })` for a bounded, repeatable read.
Supply `id`, `version`, input and result schemas, and `run` on Title. Require `workflow.steps`
in the workflow policy. Test a restart just after a saved result and allow repeats before
commit. For bounded reads, use `workflow.map(urls, url => workflow.step(Title, url), { key: String, concurrency: 2 })`
on unique URLs. Each answer commits independently and results keep input order. Use an activity
for quotas, worker placement and independent retries.
