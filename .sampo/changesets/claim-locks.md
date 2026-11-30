---
'npm/@okikio/storage': patch
'npm/@okikio/utils': patch
---

PostgreSQL workflow claims and submissions no longer hold a lock for the whole namespace. A claim now waits only for
claims by hosts that share a compute node with a declared capacity. The unique dedupe index decides duplicate
submissions, and a root run waits only for other roots of the same policy while it checks pending-root limits.
Registration locks each compute node it saves instead of the namespace.
