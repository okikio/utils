---
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

The PostgreSQL workflow store has audited operator controls. `drainHost(id, audit)` stops new claims on a host.
`rerun(ref, audit)` accepts a new run like a root run that ended. `promote(ref, job, band, audit)` moves a ready job to
another band. `cancelWhere(filter, options)` cancels up to 1000 unfinished runs under a scope prefix, and only counts
them with `dryRun`. `configureScope` and `configureConstraint` take an optional `audit` and now return the new
`revision`. Each control writes its audit row in the same transaction as the change. When the caller passes the revision
it last read, the control fails with `control_conflict` if it changed since.
