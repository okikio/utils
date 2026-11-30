---
'npm/@okikio/storage': minor
'npm/@okikio/utils': patch
---

The PostgreSQL workflow store keeps a compute node's `capacity` as unit rows in a new `capacity` table (schema revision
5). A claim locks free units with `FOR UPDATE SKIP LOCKED`, so hosts under one shared node claim at the same time
instead of waiting for one capacity check, and the per-claim count of running jobs is gone. A unit is free again as soon
as its job is no longer claimed, so no other operation writes to it. Registration refuses a compute capacity above
65,536 units. Drain workers and call `migrate()` to upgrade; workers fill the units when they register again.
