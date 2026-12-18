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
