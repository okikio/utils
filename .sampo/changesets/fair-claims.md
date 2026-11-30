---
'npm/@okikio/storage': minor
'npm/@okikio/scheduler': minor
'npm/@okikio/utils': minor
---

The PostgreSQL workflow store now claims jobs in fair order. Jobs wait in leaves of a scope tree, and each claim walks
that tree by stride passes, so one tenant that queued 10,000 jobs does not make another tenant's one job wait behind
them. Jobs of a scope that also has child scopes run as one more child of that scope. A leaf whose jobs a host cannot
take now is passed over for the rest of the batch. Every 16th pick takes the oldest job that waited longer than 60 s,
whatever its scope; set `open({ fairness: { every, ageLimitMs } })` to change this. A settled job's charge moves toward
the time it really ran, and a lost claim whose job is ready again returns its charge.

`@okikio/scheduler/fair` keeps its passes as whole numbers and exports `step()`, `hash()`, `Stride`, `Weight`, `Self`,
`cost()`, `correct()`, `average()`, `Scale` and `DefaultDemand`, so a store can compute the same order.
