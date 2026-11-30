---
'npm/@okikio/workflow': minor
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

Workers claim up to 16 jobs per transaction through the new optional `ExecutionStore.takeBatch()`, which the
PostgreSQL store implements. It never takes more than the free slots of the host and its compute ancestors. Host
renewal and recovery now run on their own timers, so they no longer delay claims. A notification wakes the worker after
a further 5 ms, so a burst of inserts causes one scan. A PostgreSQL store opened without notifications reports a
`workflow.notifications` warning notice.
