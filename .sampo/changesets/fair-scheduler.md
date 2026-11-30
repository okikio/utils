---
'npm/@okikio/scheduler': minor
'npm/@okikio/utils': minor
---

Add `@okikio/scheduler/fair`, an in-memory hierarchical fair scheduler. Work is grouped by a `/` scope such as
`acme/sales`, and every prefix is a tenant that gets a share by weight among its siblings with work waiting. It has
priority bands 1 to 5 (weighted 64:16:4:2:1, or strict with promotion), a `topBand` per scope, `maxActive`, GCRA rates,
floor and ceiling shares, limits that descendants inherit, shared constraint keys, dominant-share costs with a settle
correction, continue-first work, lanes, an age sweep, and `explain()`, which names what holds an item back.
`parseScope()` is the one parser of scope paths.
