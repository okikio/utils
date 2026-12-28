# `@okikio/runtime/usage`

A job ran for two seconds. How much CPU did it use, and how much memory at its peak? `usage` reads those numbers from
the Linux files that hold them: `/proc/<pid>/` for one process, and cgroup v2 files for a whole container.

Every counter is an exact `bigint`. A counter that this host cannot read is `'unavailable'`, not zero, so a missing
number never looks like no usage.

## Measure one call

```ts runnable
import * as context from '@okikio/context';
import * as usage from '@okikio/runtime/usage';

await using ctx = context.create({ id: 'resize' });
const { usage: used } = await usage.measure(ctx, { pid: 'self' }, async () => {
  // Work that allocates 16 MiB.
  new Uint8Array(16 * 1024 * 1024).fill(1);
});
console.log(
  typeof used.cpu.userNs === 'bigint' || used.cpu.userNs === 'unavailable',
);
```

```text output
true
```

Deno 2 treats `/proc` and `/sys` as privileged paths. It reads them only with `--allow-all`; `--allow-read` is not
enough. Without that permission, every counter is `'unavailable'`. The module never throws for a denied read. Node and
Bun need no flag.

## What a reading holds

| Field | Process (`{ pid }`) | Cgroup (`{ cgroup: true }`) |
| --- | --- | --- |
| `cpu.userNs`, `cpu.systemNs` | `/proc/<pid>/stat`, 10 ms resolution | `cpu.stat`, 1 µs resolution |
| `cpu.throttledNs` | unavailable | `cpu.stat` |
| `memory.rssBytes` | resident set (`VmRSS`) | anonymous memory (`memory.stat`) |
| `memory.peakBytes` | high-water mark (`VmHWM`) | `memory.peak` |
| `memory.currentBytes` | same as `rssBytes` | `memory.current` |
| `io.readBytes`, `io.writeBytes` | `/proc/<pid>/io` | `io.stat`, all devices |
| `net.rxBytes`, `net.txBytes` | `/proc/<pid>/net/dev`, without `lo` | the same file of this process |
| `pressure` | absent | `some avg10` of the three pressure files |

Network counters belong to a network namespace, not a process. They are exact for a container or for a child with its
own namespace. In a shared namespace they include other processes. `net.scope` is always `'namespace'` to say so.

## Combine readings

- `read(target, options)` takes one reading.
- `delta(a, b)` subtracts two readings. A counter that went backwards gives `'unavailable'`. Memory keeps the larger
  peak and the second reading's levels.
- `measure(ctx, target, fn)` reads before and after `fn`. Wall time comes from `performance.now()`.
- `settle(ctx, target, fn)` retains the call outcome on failure. Check `result.ok` to choose between `value` and
  `error`. Check `'usage' in result` before recording counters. A final read failure appears as `readingError` and
  leaves the call outcome intact. If the first reading fails, the call never starts and `settle` rejects.
- `sample(ctx, target, { intervalMs })` reads until the context ends. Each reading's peak is the largest memory seen.
- `encode()` and `decode()` convert a reading to and from JSON, where counters are base-10 text. `UsageSchema` is the
  checked JSON form, and it keeps fields it does not know.

A process that has ended cannot be read. To measure a child process, read the cgroup that holds it, or read the child
from its own code.

## Files

- `mod.ts`: `read`, `delta`, `sample`, `measure`.
- `proc.ts`: parsers of `/proc/<pid>/` files. `USER_HZ` explains the 10 ms CPU resolution.
- `cgroup.ts`: parsers of cgroup v2 files.
- `schema.ts`: JSON form.
- `fixtures/`: `hybrid/` was recorded on a host with cgroup v1 controllers and an empty unified hierarchy. `v2/` holds
  files in the kernel's cgroup v2 format, including a command name with parentheses and a counter above 2^64.
