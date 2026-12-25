---
npm/@okikio/storage: patch
---

Count delayed work as queued in the PostgreSQL queue's `stats()`. Before, an item that was not due yet appeared in no count, although it held capacity.
