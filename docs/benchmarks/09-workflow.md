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
| 32 sequential operations | Rebuild | 33 | 463.1 (416.2–560.3) | 397.1 | 152.5 |
| 32 sequential operations | Resume | 1 | 399.6 (356.2–493.0) | 339.9 | 149.4 |
| 32 sequential operations | Utils local steps | 1 | 55.1 (44.2–60.6) | 53.0 | 129.2 |
| 32 sequential operations | DBOS local steps | 1 | 13.2 (11.8–21.4) | 10.0 | 133.1 |
| 25 HTTP pages | Rebuild | 14 | 404.9 (330.6–461.4) | 310.0 | 153.9 |
| 25 HTTP pages | Resume | 1 | 303.4 (266.8–600.8) | 258.6 | 158.0 |
| 25 HTTP pages | Utils local steps | 1 | 85.0 (69.3–109.0) | 80.4 | 151.6 |
| 25 HTTP pages | DBOS local steps | 1 | 20.6 (15.8–30.0) | 24.8 | 148.7 |

All crawler jobs reached two simultaneous reads. The previous report measured 78.2 ms for
the local chain and 111.0 ms for the local crawl. The new medians are 30% and 23% lower.
Utils still took 4.2 times as long as DBOS on the chain and 4.1 times as long on the crawl.
These are separate runs on loopback. The changes include scheduling, SQL and client work.
For example, two intermediate builds took 83.1 and 78.9 ms on the crawl. Their timings
overlap the final range, so these runs cannot isolate the gain from a single SQL change.

A separate second-job profile counted 4,271 client statements for a rebuilt chain, 3,659
with resume and 322 with local steps. The crawl counts were 2,522, 2,563 and 381.
Before the changes, a local profile counted 561 for the chain and 629 for the crawl.
These totals include variable background polling.

### What still costs a database call?

On this host, each new local answer or map instruction went from eleven SQL statements
to six including transaction control. The crawl recorded 25 answers and 13 map instructions.
All 38 transactions followed the same sequence.

1. Open the transaction and set its timeouts.
2. Lock the host and run together. Hosts with compute ancestors still lock those ancestors first.
3. Read the live lease and history budget after the lock. A sibling may have spent the last
   available bytes while this transaction waited.
4. Insert one instruction and commit. Recovery can reuse it even if another page is still loading.

The worker waits for four statements inside the transaction, down from nine. This counts
client calls. The profile does not measure network packets or PostgreSQL CPU time.
The budget check still scans saved instructions, so longer histories cost more to check.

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
