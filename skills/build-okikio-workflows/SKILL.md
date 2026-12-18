---
name: build-okikio-workflows
description: Run background work with @okikio/task, @okikio/workflow, and @okikio/storage. Use for worker lifecycles, durable admission, retries, PostgreSQL storage, and recovery after a process restarts.
---

# Build Okikio workflows

1. Decide what the caller must see and what has to survive process loss. Use the [recovery guide](references/recovery.md).
2. Check the installed Task or Workflow release and its public storage adapter exports before choosing retry or recovery
   options.
3. Test admission, completion, and recovery with the intended storage adapter. Include a duplicate submission,
   a worker restart, and the status returned to the caller.
