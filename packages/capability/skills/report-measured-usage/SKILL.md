---
name: report-measured-usage
description: Record usage or telemetry with optional metadata, persist meter receipts, or render an aggregate report with Utils. Use when a value is missing a dimension, retries can duplicate a reading, or a report must explain unattributed usage.
---

# Report measured usage

1. Decide which quantity the application can verify, such as bytes accepted by a download. Record it once under a retry-stable key.
2. Use [the meter example](references/readings.md) when a reseller, browser or region might be missing. Use reusable attribute definitions for metadata and let the effect recipient accept the amount with its capture-time diagnostics.
3. Decide who owns persistent receipts. If using a workflow outbox, acknowledge effects after the final destination retains them. Scope deduplication by tenant and meter as well as key.
4. Decode attributes with `meter.attributes`. Use `query.selection` to choose report inputs and `aggregation.evaluate` to make groups. Display `unattributed` and `overflow` separately. Include the quantity in the report total and display coverage beside it.
5. Check one incomplete observation from receipt to rendering. Use 30 bytes with a known browser and 100 bytes without one. Check that the total is 130 and the report shows a distinct 100-byte unattributed row.

Install with `npm install @okikio/capability @okikio/schema @okikio/query` or
`deno add jsr:@okikio/capability jsr:@okikio/schema jsr:@okikio/query`.
Save the [report](references/readings.md) as `report.ts` and run `deno run report.ts`.

[Package guide](../use-utils-capability/SKILL.md) · [Public imports](../use-utils-capability/references/imports.md)
