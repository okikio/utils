# Admit background work and recover after a restart

Use [Task](https://github.com/okikio/utils/blob/main/packages/task/README.md) for work whose state lives in one process.
Use [Workflow](https://github.com/okikio/utils/blob/main/packages/workflow/README.md) and a durable
[Storage adapter](https://github.com/okikio/utils/blob/main/packages/storage/README.md) when another worker must
be able to recover recorded work. Check for an exported adapter such as `@okikio/storage/workflow/postgres`.

For a CSV import, validate the upload, save the source, and accept the workflow in the transaction supported
by your adapter. Return a run reference after commit. The API owns admission and status. The worker owns execution
and records progress through the workflow runtime. The client uses the reference to follow the result.

Reuse a stable command identity when retrying a submission according to the admission contract. Use a stable
identity for retried external effects and verify what the destination does with duplicates.

Start with the [complete workflow walkthrough](https://github.com/okikio/utils/blob/main/docs/workflows/01-basics.md).
Stop a worker after it takes the job, restart it, and inspect both the run result and the saved rows. Use the actual
PostgreSQL adapter for database recovery assertions.

## Prove that the same import resumes

Submit an import for file `upload-42` using a stable key such as `invoice-import:upload-42`. Keep the run reference
that admission returns after commit. Submit the same command again with the same key and compare the returned
reference with the first one. A new key represents new work.

Stop the worker after it claims the job. Start another worker against the same database and look up the original
run reference. Check that the saved import result belongs to that run. If the worker can fail after a business
write but before recording completion, assert against the business store too. For example, one invoice row should
exist for the invoice's stable ID, even if the activity ran twice.

If the import sends a notification, verify that a retry uses the same event key. A completion in workflow history
and a delivery accepted by the destination are different events. Check delivery at the destination when you need
a delivery guarantee.
