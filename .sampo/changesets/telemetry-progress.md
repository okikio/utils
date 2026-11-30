---
'npm/@okikio/telemetry': minor
'npm/@okikio/utils': minor
---

Use `@okikio/telemetry/progress` to report progress as telemetry. `report()` sends a progress event, `stage()` opens a
span per stage so a trace keeps the order of stages, and `latest()` keeps only the newest snapshot per run and job
under a byte budget.
