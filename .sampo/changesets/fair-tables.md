---
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

The PostgreSQL workflow schema moves to revision 4, which adds the tables of fair scheduling: `nodes` (one row per
node of the scope tree, under each priority band), `scopes` (the policy of one scope path in every band),
`constraints` (shared limits that are not tenants), `runs.priority`, and each job's leaf, lane, class, demand, cost
and constraint keys. Drain workers and call `migrate()` to upgrade. The upgrade turns a stored
scope that breaks the scope path rules, such as `a//b`, into one percent-encoded segment (`a%2F%2Fb`). It stops with
`scope_invalid` or `scope_conflict`, and changes nothing, when a scope has no valid form or its escaped form is already
in use by a run with the same key. Claims do not use the new tables yet.
