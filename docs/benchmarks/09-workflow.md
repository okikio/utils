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
only used by this comparison. Use the same database server for all three modes.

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

The task rotates through all six adapter orders for each workload. Each fresh process runs two jobs.
The report verifies every title and operation count outside timing and takes the median of the second
jobs. Raw JSON lines include first jobs too. The timer starts before submission and ends after the
result returns. Worker startup and migration are excluded. CPU includes the local HTTP server and the
Node client, excluding PostgreSQL. RSS is a process snapshot after a job, not a retained heap measurement.

- `cold` rebuilds on each advance. `live` retains at most one parked root per worker. Both use
  `workflow.serve`, independently leased activities, two activity slots, notifications and a 10 ms
  polling fallback. The client waits for completion with a 10 ms observation interval.
- `dbos` uses [DBOS.runStep](https://docs.dbos.dev/typescript/reference/workflows-steps) inside a
  registered workflow. These steps run locally. This compares application completion times with
  different delivery guarantees. Only the comparison between the two Utils modes isolates reuse.

For a separate SQL profile, run the following with the test URL set. The Postgres.js debug hook counts
client statements including transaction control, background work and polling during each job. The count
can vary across runs. It cannot tell you the number of network round trips.

```sh
node bench/workflow/comparison/run.ts cold crawl --statements
node bench/workflow/comparison/run.ts live crawl --statements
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
The [worker implementation](https://github.com/okikio/utils/pull/195) uses the same PostgreSQL schema in both modes. All 72 jobs returned the expected titles
with one handler call per item. For each mode, take the second job from each of six processes and report their median.

| Workload | Mode | Generator starts | Wall ms (range) | Node CPU ms | RSS MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 32 sequential operations | Rebuild | 33 | 632.5 (615.0–672.2) | 471.7 | 170.0 |
| 32 sequential operations | Resume | 1 | 466.2 (445.9–513.2) | 418.8 | 151.0 |
| 32 sequential operations | DBOS local steps | 1 | 13.7 (13.5–14.6) | 10.4 | 132.6 |
| 25 HTTP pages | Rebuild | 14 | 362.4 (347.0–375.5) | 293.7 | 159.6 |
| 25 HTTP pages | Resume | 1 | 354.1 (332.1–386.7) | 277.9 | 158.8 |
| 25 HTTP pages | DBOS local steps | 1 | 18.9 (17.6–19.9) | 24.1 | 149.0 |

Sequential jobs took about 26% less elapsed time with reuse. Crawl samples overlap. A previous run
measured 355.3 ms rebuilding and 356.3 ms resuming, so do not assume a crawl speedup.
A separate instrumented run counted 2,468–2,585 Utils client statements per crawl and 4,776–4,808
per chain across both modes. The main remaining question is how much of that work a local durable
operation can avoid when it does not need an independent lease. Replacing the delivery contract
for browser launches or externally visible writes would require separate recovery tests.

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
