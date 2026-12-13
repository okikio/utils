---
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

Use `store.fanout` in a PostgreSQL activity to admit up to sixteen named successors together. Repeating the
same event and routing plan on a replacement worker returns the original run references. Keep the routing
version and inputs available for retries. A changed plan fails with `receipt_conflict`.
