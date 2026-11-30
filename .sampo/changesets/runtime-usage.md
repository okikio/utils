---
'npm/@okikio/runtime': minor
'npm/@okikio/utils': minor
---

Use `@okikio/runtime/usage` to read the CPU, memory, storage I/O and network usage of a process or of its cgroup on
Linux. Every counter is an exact bigint, or `'unavailable'` when the host cannot read it. `measure()` wraps one call,
`delta()` subtracts two readings and `sample()` reads on an interval until a context ends.
