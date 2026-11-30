---
'npm/@okikio/workflow': minor
'npm/@okikio/storage': minor
'npm/@okikio/sql': minor
'npm/@okikio/utils': patch
---

`placement.session()` accepts `borrows`, the session policy's `maximumBorrows`, with the reference's `id`. The
saved placement then carries `session: { id, borrows }`, and the PostgreSQL workflow store treats the session's
borrows as capacity: it claims at most `borrows` jobs of one session at one time and passes over the rest until one
settles, instead of letting the owner refuse them as `busy`. The borrows are `borrow` unit rows of the owner
`session:<id>` in the `capacity` table, made when a job is saved, so no new migration is needed. A claim never waits
for a borrow, and the candidate scan leaves out the jobs of a session whose borrows are all held. A placement with a
`session` requires an exact executor (`on`), and nested placements with different sessions are rejected.
`@okikio/sql/postgres` adds `fn.concat()`.
