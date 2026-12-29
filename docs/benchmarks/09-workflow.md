# Measure the cost of resuming a workflow

A worker may rebuild a workflow from recorded answers or resume the generator it parked on its last turn.
The second option skips generator code and codecs for completed rounds. It still needs a claim, a history
snapshot and a guarded commit. Use the three measurements below to tell those costs apart.

## Verify recovery first

Run the [saved crawl](../../examples/crawl-saved/README.md) and the execution tests on a disposable
PostgreSQL database. The crawl kills Node after committing the first page and resumes under Deno.
The execution suite holds one page open while two siblings commit, replaces the worker and
checks which pages run again. It also races two answers for the last instruction or byte budget.

```sh
mise run db:fixture -- mise run test:postgres \
  tests/workflows/execution.test.ts tests/workflows/consumers.test.ts
```

## Compare the interpreter

```sh
node packages/workflow/replay/steps.bench.ts
```

The second group compares the same sequential generator across all wakes. A synthetic store makes
one more answer available each turn. It excludes timer delay, codecs, SQL, the claim and validating
a cached cursor against a snapshot. A large speedup here can coexist with a small end-to-end change.

## Compare complete jobs on PostgreSQL

Run from the prepared checkout with Node 26. Keep DBOS in the disposable workspace. The SDK is
only used by this comparison. Use the same database server for all four modes.

```sh
mkdir -p .tmp/live
npm install --prefix .tmp/live --ignore-scripts --no-audit --no-fund @dbos-inc/dbos-sdk@5.9.0
mise run db:fixture -- mise run bench:workflow
```

If you already have an isolated database whose name ends in `_test`, export its URL as
`UTILS_TEST_DATABASE_URL` and run `mise run bench:workflow`. The task creates workflow tables, run
namespaces and separate DBOS schemas. Discard the test database afterward.

[Both adapters](../../bench/workflow/comparison/) drive the same generator. One workload chains 32
small operations that perform no application I/O. The other fetches 25 local HTML pages in 13 rounds, follows links
found in responses, skips duplicates and cycles, and keeps at most two requests in flight. Each response
has a title and about 8 KiB of text. Both return titles in discovery order. The site is a fixture for
Utils, independent of the deployed crawler.

The task rotates through eight balanced adapter orders for each workload. Each fresh process runs two jobs.
The report verifies every title and operation count outside timing and takes the median of the second
jobs. Raw JSON lines include first jobs too. The timer starts before submission and ends after the
result returns. Worker startup and migration are excluded. CPU includes the local HTTP server and the
Node client, excluding PostgreSQL. RSS is a process snapshot after a job, not a retained heap measurement.

- `cold` rebuilds on each advance. `live` retains at most one parked root per worker. Both use
  `workflow.serve`, independently leased activities, two activity slots, notifications and a 10 ms
  polling fallback. The client waits for completion with a 10 ms observation interval.
- `local` runs `workflow.step` inside one activation. Each read holds a slot through its
  PostgreSQL commit. The crawler sets `concurrency: 2` in [its map](../../bench/workflow/comparison/utils.ts).
  DBOS uses `Promise.all` over the same batches. Check `peakReads` for actual overlap.
  The sequential workload removes that scheduling difference.
- `dbos` uses [DBOS.runStep](https://docs.dbos.dev/typescript/reference/workflows-steps) inside a
  registered workflow. These steps run locally. This compares application completion times with
  different delivery guarantees. Only the comparison between cold and live isolates reuse.

For a separate SQL profile, run the following with the test URL set. The Postgres.js debug hook counts
client statements including transaction control, background work and polling during each job. The count
can vary across runs. It cannot tell you the number of network round trips.

For local steps, the same flag also reports time from submission to the first checkpoint,
wall time with at least one checkpoint in flight, gaps between writes and the time from
the last answer to observing the result. Overlapping writes count once. These intervals
include other work that happens concurrently. Use them to locate a delay, not to attribute
CPU time to the database. Leave this diagnostic off for the comparison above.

```sh
node bench/workflow/comparison/run.ts cold crawl --statements
node bench/workflow/comparison/run.ts live crawl --statements
node bench/workflow/comparison/run.ts local chain --statements
node bench/workflow/comparison/run.ts local crawl --statements
```

## Decide whether to move a scan to a worker

```sh
mkdir -p .tmp/live
tools/node_modules/.bin/wasm-as --enable-simd \
  bench/workflow/comparison/scan.wat -o .tmp/live/scan.wasm
node bench/workflow/comparison/scan.ts
```

The scan counts `<` bytes in the same 25 HTML fixtures. The scalar tail handles lengths that are not
multiples of 16. Compare each implementation's count against 288 per corpus and 36,864 across 128
passes. Each measurement reports the median of 51 runs. SIMD includes copying each page into Wasm
memory. Two prestarted threads each hold part of the corpus. Their time includes dispatch and joining,
excluding initial page transfer and worker startup. The larger workload repeats cached input. This
experiment cannot measure HTML parsing, page fetches or workflow latency.

## Local results

Apple M1 Pro, Node 26.15.1, PostgreSQL 17.9 on loopback, DBOS SDK 5.9.0.
All 128 jobs returned the expected titles with one handler call per item.
Each row reports medians for the second job from each of eight fresh processes.
The parentheses show the fastest and slowest of those eight jobs.

| Workload | Mode | Generator starts | Wall ms (range) | Node CPU ms | RSS MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 32 sequential operations | Rebuild | 33 | 472.8 (425.9–526.1) | 401.8 | 151.6 |
| 32 sequential operations | Resume | 1 | 392.0 (344.6–481.8) | 338.3 | 149.9 |
| 32 sequential operations | Utils local steps | 1 | 50.5 (49.7–62.4) | 45.4 | 134.7 |
| 32 sequential operations | DBOS local steps | 1 | 14.1 (12.6–23.4) | 9.8 | 131.8 |
| 25 HTTP pages | Rebuild | 14 | 417.2 (337.9–737.7) | 311.0 | 159.3 |
| 25 HTTP pages | Resume | 1 | 273.0 (246.1–301.1) | 245.3 | 159.7 |
| 25 HTTP pages | Utils local steps | 1 | 61.6 (53.5–78.7) | 64.0 | 153.2 |
| 25 HTTP pages | DBOS local steps | 1 | 17.9 (16.9–28.2) | 23.1 | 148.4 |

All crawler jobs reached two simultaneous reads. On the same machine before batching
(`96e0cee2`), the local crawl took 81.6 ms (70.4–93.3) and the chain took 60.4 ms
(58.9–81.4). The medians fell 25% and 16%. The ranges overlap. DBOS also varied,
from 19.7 to 17.9 ms for the crawl. The chain stayed at 14.1 ms. The new local
medians are still 3.4× and 3.6× the corresponding DBOS times.

A separate second-job profile counted 241 client statements for the local crawl
and 203 for the chain, down from 413 and 338. These totals include variable polling.
The local crawl recorded 25 answers and 13 map instructions. Only local checkpoints
changed. The activity modes still have separate claims and are sensitive to worker
scheduling. For example, the rebuilt crawl took 373.4 ms before this change.

### What still costs a database call?

On a Postgres.js host without compute ancestors, a new local checkpoint now sends
three statements in [one batch](../../packages/storage/workflow/postgres/checkpoint.ts).
Previously the worker awaited six statements including transaction control.

1. Set transaction-local timeouts.
2. Lock the live host and run. Record whether both locks succeeded for this epoch and policy.
3. Insert only if the lock succeeded, the claim is still live, and history has room.
   At Read Committed, this statement sees bytes spent by siblings while the lock was busy.

Each batch commits one instruction. A duplicate, missed lock or full budget returns
no inserted row. The ordinary guarded transaction resolves the saved answer or error.
A failed connection can hide a successful commit. Replay checks the saved path before
running the read again. A worker with compute ancestors still locks them root first.

The worker reuses the SQL for a claim. PostgreSQL still counts instructions and sums
history on each write. The job also pays for submission, fair scheduling, finalization
and the client’s observation interval. The comparison includes all of those costs.

### Where to measure next

In four separate diagnostic crawler runs, the median second job took 62.5 ms.
At least one checkpoint was in flight for a median 21.95 ms. The median time before
the first checkpoint was 15.0 ms, the gaps between writes took 13.1 ms and the time
after the last write was 11.2 ms. These are independent medians. They need not add
up to the median job duration.

Even instant writes would leave time outside the checkpoint calls. Measure submission
to activation and finalization to client observation separately before changing the
scheduler. The client polls every 10 ms, so the last interval can include a wait
after PostgreSQL has already committed the result.

Choose local steps for bounded repeatable work. Keep independently leased activities when a
browser, a remote worker, a retry policy or a resource quota must outlive the current activation.
A local callback that performs an external write can repeat that write after a crash.

## Earlier interpreter and scan measurements

The isolated interpreter showed a larger difference. Mitata mean times for all turns combined were
940 µs rebuilding and 73 µs resuming at 32 steps. At 128 steps those times were 14,351 µs and 278 µs.
This excludes validating and indexing the storage snapshot.

| HTML scan | 25 pages, µs | 3,200 page scans, µs |
| --- | ---: | ---: |
| Uint8Array.indexOf | 340 | 43,937 |
| Node Buffer.indexOf | 29 | 1,913 |
| Wasm SIMD | 18 | 2,078 |
| Two workers with SIMD | 34 | 1,111 |

All four paths counted the same markers. For 25 pages, handing work to threads cost more than
it saved over one SIMD scan. At 3,200 page scans, the two-worker result benefited from preloaded
data. Measure transfer costs before moving real pages between workers.
