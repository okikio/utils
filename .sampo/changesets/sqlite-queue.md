---
npm/@okikio/storage: minor
npm/@okikio/utils: minor
---

Keep a work queue in SQLite with `@okikio/storage/queue/sqlite`. It takes any connection with `prepare()`, such as `node:sqlite`, `bun:sqlite`, Cloudflare D1 or a connection made for `@okikio/opfs`. Each change is one statement, so the host needs no transactions.
