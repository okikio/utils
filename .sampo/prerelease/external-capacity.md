---
'npm/@okikio/storage': minor
'npm/@okikio/utils': minor
---

Keep PostgreSQL compute slots reserved when an external process outlives its worker. Drain workers and migrate
to schema revision 8. Call `store.allocate` before launch and `store.confirmStopped` only after the provider
has permanently stopped that launch. Inspect unresolved launches with `store.allocations`.
