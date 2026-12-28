---
npm/@okikio/sql: patch
---

Discard a disconnected node-postgres client during checkout and let the caller catch the failed query. If a COMMIT reply is lost, check the saved result before attempting another write.
