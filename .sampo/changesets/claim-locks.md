---
'npm/@okikio/storage': patch
'npm/@okikio/utils': patch
---

PostgreSQL workflow claims and submissions no longer hold a lock for the whole namespace. A claim now waits only for
claims by hosts that share a compute node with a declared capacity. A submission waits only for the same idempotency
key, or, for a root run, for other roots of the same policy. Registration locks each compute node it saves instead of
the namespace.
