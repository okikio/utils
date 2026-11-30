---
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

The PostgreSQL workflow store now activates workflow runs in fair order across scopes, as it claims jobs. Ready runs
are grouped by scope and band, and each activation walks the same tree by the activation pass `apass`, with cost 1.
Before, an activation took the oldest ready run of the namespace.
