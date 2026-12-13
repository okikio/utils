---
'npm/@okikio/capability': patch
'npm/@okikio/utils': patch
---

Use `@okikio/capability/effect/meter/standard` for the standard usage meters: CPU, memory peak, storage, network, wall
time and queue wait. `standard.usage()` records one reading per available counter of a `@okikio/runtime/usage` delta.
