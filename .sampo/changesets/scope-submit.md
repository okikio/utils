---
'npm/@okikio/workflow': minor
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

A submitted run's `scope` is now a partition path, such as `acme/sales/emea`. The client and the PostgreSQL store
check it with the same parser and throw `ScopeError` for a value that breaks the path rules. Submissions accept a
`priority` band from 1 to 5, and a submitted activity accepts `demand` and `constraints`. Activity options in a
workflow accept a `scope` below the run's scope, a `demand` and `constraints`. None of these options is part of the
dedupe key or of an instruction digest.

The PostgreSQL store saves each new job in the fairness tree: its leaf is the run's scope under the requested band,
lowered to the scope's `top_band` (3 when none is set), and the store saves every tree node from the root to the leaf.
The new `partition` namespace of `@okikio/workflow` exports the checks. Claims do not use the tree yet.
