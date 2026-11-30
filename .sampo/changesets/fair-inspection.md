---
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

The PostgreSQL workflow inspector can now show fair scheduling. `scopes()` lists scope policies with the ready and
claimed jobs of each subtree. `constraints()` lists constraint keys with their live claims. `capacity()` lists the
capacity units of each owner and how many are held. `dispatches()` reads per-minute claim totals of a scope prefix.
`explain(ref, job)` reports each claim test for one job, in claim order, with a reason and the time it can pass next.

Schema revision 6 adds the `dispatches` table, which each fair claim batch adds to, and the `changes` table for the
audit of operator controls. `prune()` deletes claim totals older than 14 days. Upgrade with `migrate()` while hosts are
drained, as for earlier revisions.
