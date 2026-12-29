---
name: use-utils-storage
description: Store application state, queues, and workflow progress in memory or a database. Use when integrating or debugging @okikio/storage in TypeScript.
---

# @okikio/storage

Pick the store for the required lifetime. A memory store survives closing a cell only while the process keeps the same store. Reopen with the same contract and schema.

Install with `npm install @okikio/context @okikio/schema @okikio/storage`
or `deno add jsr:@okikio/context jsr:@okikio/schema jsr:@okikio/storage`.

## Save a row and queue work

Bind `const jobs = store.jobs(policy)` on the PostgreSQL workflow store.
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

## Resume a local read

Use `workflow.step` for a read you can safely repeat. With Postgres.js, keep
Read Committed isolation so each checkpoint sees what other pages saved while
it waited for the run lock. No batching option is needed. Each answer commits
independently. After a lost reply, resume the same run so replay can reuse
that answer. Put external writes behind a receipt or an idempotency key.

## Reopen a saved draft

```ts
import * as state from '@okikio/context/state';
import * as stores from '@okikio/storage/state';
import * as schema from '@okikio/schema';

const store = stores.memory();

await using restored = await state.open({
  store,
  contract: 'draft.v1',
  value: schema.string(),
  initial: () => '',
});
const draft = restored.reader.get();
```

## Run the example

- [Reopen a saved draft with a new owner](../reopen-saved-state/SKILL.md)

## Look up an API

[State](references/state.md) · [Workflow](references/workflow.md) · [All imports](references/imports.md)
