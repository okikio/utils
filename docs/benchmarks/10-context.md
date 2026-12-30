# Measure the cost of a progress cell

A task can update progress before a screen opens. Creating that cell used to allocate
a reader and its functions even when the task finished without a screen. The first
`cell.reader` access now builds the reader. All instances reuse the same field getters.
A subscription still owns delivery and cleanup.

## Time a complete lifetime

From a prepared checkout, run the [cell benchmark](../../packages/context/state/cell.bench.ts)
and the [delivery benchmark](../../packages/context/state/progress.bench.ts).

```sh
node packages/context/state/cell.bench.ts
node packages/context/state/progress.bench.ts
```

On an Apple M1 Pro with Node 26.15.1 and Mitata 1.0.34, each column shows the median
of three fresh processes' mean times in nanoseconds. Parentheses show the range of those
means. The baseline used the cell from `450bdf68` with the same benchmark. Mitata warmed
each case. Each process measured one version, alternating the order between pairs.

| Work on one numeric cell | Before | After |
| --- | ---: | ---: |
| Create and close | 1,318 (1,309–1,336) | 552 (548–555) |
| Create, write, read and close | 1,482 (1,478–1,485) | 865 (858–893) |
| Create, subscribe, write and close | 4,541 (4,538–4,676) | 4,524 (4,363–4,551) |
| Read and replace on an existing unobserved cell | 16.6 (16.4–23.1) | 5.5 (5.3–5.5) |

The one-subscriber ranges overlap. A task that subscribes immediately should expect
the memory saving below. Its overall lifetime may take about the same time.

## Measure retained memory separately

Each process kept 50,000 numeric cells alive in a preallocated array. The table shows
the median of three processes per case. Peak RSS includes the runtime and disposal.

| Kept alive | Heap bytes per cell before → after | Peak RSS in MiB before → after |
| --- | ---: | ---: |
| Writer only | 2,393 → 473 | 248 → 115 |
| Writer and reader | 2,393 → 682 | 246 → 122 |
| Writer, reader and one callback | 4,262 → 2,559 | 376 → 276 |

Run each mode in a fresh process. Keep the array reachable during collection. Subtract
the initial heap before dividing by the count. This estimates live JavaScript heap on this
runtime. It cannot show every temporary allocation or prove the absence of leaks.

```sh
for mode in owner reader observed; do
  node --expose-gc --input-type=module - "$mode" <<'JS'
import { argv, memoryUsage, resourceUsage } from "node:process";
import { create } from "./packages/context/state/cell.ts";

function heap() {
  globalThis.gc();
  globalThis.gc();
  return memoryUsage().heapUsed;
}

function ignore() {}

const cells = Array(50_000).fill(null);
globalThis.cells = cells;
const before = heap();
for (let i = 0; i < cells.length; i++) {
  const cell = create(i);
  if (argv[2] !== "owner") void cell.reader;
  if (argv[2] === "observed") cell.reader.subscribe(ignore);
  cells[i] = cell;
}
const bytes = (heap() - before) / cells.length;
for (const cell of cells) cell[Symbol.dispose]();
cells.fill(null);
const residual = heap() - before;
console.log(argv[2], { bytes, residual, peakKiB: resourceUsage().maxRSS });
JS
done
```

After disposal and dropping references, the one-subscriber case still showed around
10 MiB above the initial heap on both builds. This is a process-wide difference.
It does not identify which objects remain alive.

A separate check repeated five batches of 50,000 subscribed cells in each build. It held
weak references to the first 100 writers, readers and subscriptions per batch. After closing
the cells, yielding to the next turn and collecting twice, none of those sampled objects
remained reachable. The residual heap stayed below 11 MiB across the five batches.

## Attach permissions and effects to a request

Run `node packages/capability/execution.bench.ts` to measure building a view with
preconfigured handlers. This excludes checking a permission, sending an effect and
creating the original request. The table uses the same host, Node and Mitata versions
as the cell measurements. It reports the median of three process means in microseconds,
with the range in parentheses. All three baseline runs preceded the three changed runs.

| Borrowed view | Before | After |
| --- | ---: | ---: |
| Requirement only | 4.85 (4.59–4.96) | 1.21 (1.20–1.24) |
| Effect only | 5.33 (5.30–6.89) | 1.64 (1.64–1.69) |
| Both in one scope | 15.86 (15.29–15.88) | 7.38 (7.05–7.41) |
| Add a requirement and then an effect | 9.60 (9.59–10.59) | 4.33 (4.28–4.33) |

The changed version copies the original request's lifetime fields directly. It also
reuses the unbound descriptions of `check` and `emit`. Each attached method still
belongs to one request. These measurements include both changes together.

## Separate clock work from listener work

Run `node packages/context/waiting.bench.ts`. A queue signals readiness once and returns
a synchronous unsubscribe. The clock cases advance simulated time, so the results include
registration, wake and cleanup without measuring operating system timer accuracy.

On Node 26.15.1, three pairs of fresh Mitata processes alternated which build ran first.
Each row shows the median of three process means using the same awaited callback on
`80e4480e` and on the Context changes.

| Operation | Parent | Current |
| --- | ---: | ---: |
| `waitFor`, ready immediately | 298 ns | 282 ns |
| `waitFor`, ready in a microtask | 316 ns | 303 ns |
| `wait`, zero time | 1.45 µs | 1.39 µs |
| `wait`, advance one millisecond | 3.73 µs | 3.43 µs |

Both callback cases lost the first pair. The small differences are directional.
A queue is a different operation from a timed sleep. Choose the one that models the wait.

### Waiting without a request

The updated `waiting.bench.ts` also measures `waitForCallback(register)` without
a cancellation signal. In two fresh Node 26.15.1 processes on the same Apple M1 Pro,
immediate registration and cleanup took 135–160 ns without a request and 476–557 ns
with one. The unscoped case omits listener registration and removal. Use it only
if the producer will call back. The request still matters for a queue that may stall.

## Compare a callback and an iterator

The final group in `cell.bench.ts` subscribes to `state.values(reader)`, consumes
the current number and one write, then releases the subscription. Both consumers
share the same source. The iterator waits for two `next()` calls and calls `return()`.

On Node 26.15.1 on an Apple M1 Pro, one Mitata process measured 6.04 µs per
callback subscription and 6.72 µs per iterator subscription for this short
lifetime. This includes setup and release. It does not measure the cost per event
on a long stream. Use a callback for immediate delivery and choose `for await`
when a consumer needs to wait between items or leave the loop early.

## Hold the consumer and release the producer

Run `node --expose-gc bench/context-retention.ts` in a fresh Node process.
The probe now also keeps closed readers, subscription handles and spent queue
callbacks alive. Holding a resume function must not pin the request it once
waited for. A separate sample of 1,000 objects per group on Node 26.15.1
found the following after five forced collections with the handles still held.

| Objects reachable through closed handles | Before (`38944cb0`) | After |
| --- | ---: | ---: |
| Options captured by local reader callbacks | 1,000 | 0 |
| Options captured by mapped reader callbacks | 1,000 | 0 |
| Cleanup data behind completed callback waits | 1,000 | 0 |
| Signals behind completed callback waits | 1,000 | 0 |
| Signals behind unsubscribed listeners | 1,000 | 0 |

The expanded probe retained 16,000 handles. It still found the 10,000 owners
that live views share, then zero after releasing the views. A closed reader can
still hold its last value and error. The probe does not predict collection times
in other hosts or measure arbitrary objects captured by live application code.

### Earlier owner and store comparison

The earlier probe kept
10,000 final views, 1,000 stored readers, 1,000 closed mapped readers and one unsettled promise
alive. It requests five collections on separate turns. The second phase drops the consumers
and resolves the promise. Weak references let us count surviving objects without owning them.

| Objects still reachable in the first sample | Parent | Current |
| --- | ---: | ---: |
| Request owners shared with final views | 10,000 | 10,000 |
| Replaced fields and methods | 0 | 0 |
| Cancelled signals on the unsettled promise | 10,000 | 0 |
| Stores behind closed owners | 1,000 | 0 |
| Input readers of closed mapped readers | 1,000 | 0 |

After release, both builds reported zero survivors in all groups. In this Node sample the
first post-collection heap delta was 44.3 MiB before and 32.4 MiB after. The pre-collection
sample actually rose from 53.3 to 55.8 MiB. Neither is a peak or a memory budget.
Native promise reactions still wait for settlement. The [ownership guide](../context/retention.md)
explains what remains reachable and why another host may collect it later.
