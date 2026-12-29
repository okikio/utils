# Measure the cost of resuming a workflow

A worker may rebuild a workflow from recorded answers or resume the generator it parked on its last turn.
The second option skips generator code and codecs for completed rounds. It still needs a claim, a history
snapshot and a guarded commit. Use the three measurements below to tell those costs apart.

## Verify recovery first

Run the [saved crawl](../../examples/crawl-saved/README.md) and the execution tests on a disposable
PostgreSQL database. The crawl kills Node after committing the first page and resumes under Deno.
The execution suite delivers answers out of order, forces eviction and changes a handler.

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
- `local` runs `workflow.step` inside a PostgreSQL activation. It saves each read before
  continuing and never leases an activity. The local map visits its pages serially. DBOS uses
  Promise.all within a batch, so use the sequential workload to remove that scheduling difference.
- `dbos` uses [DBOS.runStep](https://docs.dbos.dev/typescript/reference/workflows-steps) inside a
  registered workflow. These steps run locally. This compares application completion times with
  different delivery guarantees. Only the comparison between cold and live isolates reuse.

For a separate SQL profile, run the following with the test URL set. The Postgres.js debug hook counts
client statements including transaction control, background work and polling during each job. The count
can vary across runs. It cannot tell you the number of network round trips.

```sh
node bench/workflow/comparison/run.ts cold crawl --statements
node bench/workflow/comparison/run.ts live crawl --statements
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
Each row reports the second job from each of eight fresh processes.

| Workload | Mode | Generator starts | Wall ms (range) | Node CPU ms | RSS MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 32 sequential operations | Rebuild | 33 | 505.5 (488.5–542.5) | 438.7 | 152.4 |
| 32 sequential operations | Resume | 1 | 407.1 (389.8–471.5) | 356.7 | 149.1 |
| 32 sequential operations | Utils local steps | 1 | 78.2 (67.2–89.5) | 71.4 | 137.4 |
| 32 sequential operations | DBOS local steps | 1 | 13.9 (13.0–14.9) | 9.9 | 131.5 |
| 25 HTTP pages | Rebuild | 14 | 408.1 (372.8–421.5) | 317.3 | 160.2 |
| 25 HTTP pages | Resume | 1 | 368.5 (352.0–377.1) | 284.5 | 159.3 |
| 25 HTTP pages | Utils local steps | 1 | 111.0 (108.5–120.2) | 95.3 | 152.7 |
| 25 HTTP pages | DBOS local steps | 1 | 18.9 (17.1–20.0) | 23.3 | 148.8 |

Automatic resume eliminated repeated root starts on both workloads. The crawler ranges overlap.
Local steps reduced the time spent scheduling each page, though DBOS still finished sooner.
A separate instrumented second job counted 4,251 client statements for a rebuilt chain, 3,579
with resume and 521 with local steps. The corresponding crawl counts were 2,595, 2,604 and 672.
A local step still needs a claim check, history accounting and a guarded transaction per answer.
These counts include polling. They do not isolate server CPU or network cost.

Choose local steps for bounded repeatable work. Keep independently leased activities when a
browser, a remote worker, a retry policy or a resource quota must outlive the current activation.
A local callback that performs an external write can repeat that write after a crash.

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
