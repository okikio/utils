---
'npm/@okikio/workflow': minor
'npm/@okikio/utils': minor
---

A durable worker now sends activity progress through `@okikio/telemetry/progress`. Each report goes to the trace, and
only the newest value of each progress effect is saved, before the attempt's result. A rejected progress write is
counted and no longer fails the activity.
