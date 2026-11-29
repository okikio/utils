---
npm/@okikio/worker: minor
---

Add `joinTree(timeoutMs)` to process handles from `start()`. It waits, without signalling, until the leader has exited and its POSIX process group is empty, and reports whether that happened in time. `start()` now returns `OwnedProcess`, which extends `Process`, so code that builds its own `Process` is unchanged.
