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
