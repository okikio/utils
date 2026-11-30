---
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

The PostgreSQL workflow store checks scope and constraint limits in its fair claim. `configureScope(scope, policy)`
sets a scope's `weight`, `maxActive`, start `rate`, `topBand` and `paused`; a limit applies to the scope's whole subtree
in every band. `configureConstraint(key, policy)` sets `maxActive`, `rate` and `paused` for a shared key such as
`host:example.com`, which a job names in `constraints`. Active counts are read from the jobs table, so a settled or
recovered job frees its place at once.
