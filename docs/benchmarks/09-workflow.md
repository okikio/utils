# Measure the cost of resuming a workflow

A worker may rebuild a workflow from recorded answers or resume the generator it parked on its last turn.
The second option skips generator code and codecs for completed rounds. It still needs a claim, a history
snapshot and a guarded commit. Start with the [complete job](#compare-complete-jobs-on-postgresql)
to see what a caller waits for. Use the [client profile](#find-cpu-work-in-the-client) to separate
copying saved answers from scheduling. [Warm workers](#compare-workers-after-warmup) answer a
different question from the first two jobs on a fresh worker.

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
  polling fallback. The client listens for results and polls every 10 ms as a fallback.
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

## Find CPU work in the client

If a page has already been saved, a replacement worker must read the saved answer before
it can skip the HTTP request. Time the conversion separately from the database read.
Run the last two commands with the disposable test URL above.

```sh
node packages/workflow/replay/pages.bench.ts
node bench/workflow/comparison/profile.ts local
node bench/workflow/comparison/profile.ts live
```

The [profiler](../../bench/workflow/comparison/profile.ts) warms up with four crawls, then samples
48 local crawls or six crawls with leased activities. Load the printed file in the Chrome DevTools
Performance panel. Look for `encode`, `decode` and `snapshotRecord` under the checkpoint, then
`claim` and `runTakeBatch` under the worker loop. A frame that waits on a query may have very few
CPU samples. Use `--statements` in a separate run to see how often the worker asks PostgreSQL.
The 100 µs sampling interval adds overhead and misses other threads. Keep it out of the DBOS timings.

### How much work reaches the PostgreSQL driver?

On the 25-page crawl, the worker used to bind the same transaction limits and
checkpoint markers on every page. An empty queue also required a separate begin,
timeout, poll and commit. The worker now sends fixed configuration as part of
[the prepared SQL](../../packages/storage/workflow/postgres/settings.ts) and
[checks an empty queue in one batch](../../packages/storage/workflow/postgres/store-placement.ts).
Job inputs and answers still travel as parameters.

The worker reuses the last deadline query and one poll per lane selection
(ordinary, finalizer, or both). Changing the host generation, lane list or
deadline filter replaces the corresponding query. Every execution reads fresh
rows. A positive poll has released its locks, so the worker checks again inside
the claim transaction. It sends the timeouts with that second check too.

#### Reproduce the driver measurements

Use a disposable loopback PostgreSQL database. Run these commands in separate
processes. Use the same comparison code on both revisions for the counters.

```sh
node bench/workflow/comparison/run.ts local crawl --warm --statements
node bench/workflow/comparison/profile.ts local
node bench/workflow/comparison/run.ts local crawl --warm
node bench/workflow/comparison/run.ts dbos crawl --warm
```

The [diagnostic](../../bench/workflow/comparison/driver.ts) counts parameters
in the driver's debug callback and observes client sockets to the database port.
Use a dedicated port with plain TCP. Writes are calls to Node's socket, not TCP
packets or database round trips. The counters include concurrent worker polls.
They never record parameter contents. Leave `--statements` off for timings.

Four processes per revision, each with four warmups and twelve measured crawls,
gave these medians per crawl. Every crawl kept 38 checkpoint calls.

| Driver work | Parent | Updated |
| --- | ---: | ---: |
| Parameters | 2,113 | 1,402 |
| Socket writes | 117 | 93 |
| Bytes written | 54,568 | 42,003 |

Four separate CPU profiles per revision sampled 192 warmed crawls each. Samples
with `toQuery` on the stack fell from 1,539 to 1,297. Postgres.js `bind` changed
little (253 to 240), while its connection `flush` fell from 1,342 to 1,056.
There were 22,407 and 19,482 active samples respectively, excluding idle and
program frames. These counts can overlap. They locate work and do not measure
server execution or time blocked on the network.

#### Compare elapsed time separately

On an Apple M1 Pro with Node 26.15.1, PostgreSQL 17.9, Postgres.js 4.4.0 and
DBOS SDK 5.9.0, eight rounds alternated parent (`5f0c2a13`), updated Utils
and DBOS with the reverse order. Use the [warm report](#compare-workers-after-warmup)
for the median of eight process medians after four warmups. All three returned
the ordered titles from 25 requests with at most two simultaneous reads.

| Local steps | Elapsed ms | Process CPU ms |
| --- | ---: | ---: |
| Parent | 28.97 | 27.59 |
| Updated | 26.69 | 25.03 |
| DBOS | 10.98 | 11.68 |

Updated Utils used less CPU and elapsed time in all eight pairs. The remaining
elapsed ratio was 2.43×. DBOS runs local steps under different delivery guarantees.
The separate `cold crawl` check, which leases activities and rebuilds on each
turn, regressed from 242.41 to 257.87 ms (median second job in eight fresh
processes). CPU was 213.35 and 213.44 ms. A ready queue can require two scans.
This comparison does not isolate the cause of the regression.

Every local checkpoint still commits independently. The stored byte and
instruction totals matched the underlying rows for all 288 Utils runs including
warmups and cold jobs. Use the [recovery checks](#verify-recovery-first) to
exercise lost replies and worker replacement separately.

### Why the worker does less work

- **Save a page.** The workflow copies a returned record and freezes every level. The encoder
  can recognize this exact copy, so it can count the encoded bytes without copying the links
  a second time. Only the workflow's own completed copies qualify. A frozen object from the
  caller may still contain a mutable array. A smaller byte limit still applies on every call.
- **Restore a page.** Read and validate each plain database row. Reuse the validated copy when
  the interpreter consumes it. The worker still checks the request path and fingerprint.
  Nothing needs to survive in memory for recovery. A missing answer can still cause a repeated GET.
- **Look for work.** A worker without compute ancestors checks for a ready job while locking its
  host generation. An empty result saves the capacity and fairness queries for that lane. A match
  still needs the usual locks, capacity count and policy checks. A job committed a moment later
  wakes the worker through a notice or the fallback poll. Filling the last activation slot no
  longer triggers a second immediate scan of activity and finalizer queues that just came up empty.

### Cost of handling saved answers

These Mitata timings compare the parent (`d1a6aad9`) with the same benchmark on the new code.
The input is a small page with two links. History restoration starts with plain JavaScript rows
after JSONB decoding and includes validation, building the path index and visiting each answer.
It excludes SQL, network traffic and running the application generator.

| Operation | Parent | New |
| --- | ---: | ---: |
| Encode one already captured page and check the byte limit | 4.74 µs | 0.82 µs |
| Validate and restore one page | 5.01 µs | 1.73 µs |
| Restore and consume 25 answers | 134 µs | 51 µs |
| Restore and consume 256 answers | 1.39 ms | 0.52 ms |

### Compare workers after warmup

Use a separate file for each adapter. To compare revisions, use the same benchmark
harness in both checkouts and alternate which revision runs first in each round.

```sh
for adapter in local dbos; do
  samples=$(mktemp)
  for round in 1 2 3 4 5 6 7 8; do
    node bench/workflow/comparison/run.ts "$adapter" crawl --warm >> "$samples"
  done
  node bench/workflow/comparison/report.ts "$samples" --warm
done
```

Each process runs 16 separate jobs. The report checks the titles and call counts for
all jobs. It takes the median of jobs 5–16 within each process, then the median of
the eight process medians. The worker, pool and JavaScript runtime stay warm.
Each crawl still submits a new request and writes its own history.

### What changed on the 25-page crawler

Node 26.15.1, Apple M1 Pro, PostgreSQL 17.9 on loopback and DBOS SDK 5.9.0.
The parent was `d1a6aad9`. Each revision used its own database on the same server.
The crawler read at most two pages at once. CPU includes the client, worker and
loopback HTTP server. PostgreSQL runs in a separate process.

| Worker | Parent wall / CPU (ms) | New wall / CPU (ms) | DBOS wall / CPU (ms) |
| --- | ---: | ---: | ---: |
| Local steps, after warmup | 38.85 / 39.61 | 34.86 / 34.52 | 14.25 / 14.85 |
| Local steps, second job | 50.88 / 52.72 | 59.29 / 53.18 | 27.97 / 29.42 |
| Leased activities, resume, second job | 324.31 / 285.35 | 315.87 / 266.52 | — |
| Leased activities, rebuild, second job | 298.77 / 279.14 | 356.01 / 310.50 | — |

After warmup Utils took less CPU in eight of eight pairs and less wall time in
seven. The second job was slower in six of eight local pairs. Even the unchanged
DBOS control moved from 24.02 to 27.97 ms across the two databases. Rebuilding
the leased workflow was slower in seven pairs. Do not extrapolate the warm result
to a new worker or to recovery.

A second comparison put all adapters in **one fresh database**. The two Utils
versions alternated which ran first. Each used a unique namespace. In another
eight pairs the warm result held. The new worker used less CPU every time and
finished faster in seven pairs. All 288 Utils histories matched their stored
instruction counts and byte totals.

| Shared database | Parent wall / CPU (ms) | New wall / CPU (ms) | DBOS wall / CPU (ms) |
| --- | ---: | ---: | ---: |
| Local steps, after warmup | 40.26 / 39.09 | 37.09 / 35.44 | 14.79 / 15.63 |
| Local steps, second job | 53.99 / 50.66 | 47.55 / 46.82 | 22.10 / 27.01 |
| Leased activities, rebuild, second job | 346.59 / 301.85 | 299.48 / 276.54 | — |

The second-job and rebuild results changed direction. The comparison cannot
establish a reliable speedup for those cases or isolate database placement as
the cause. Across the two warm comparisons, local steps used 9–13% less process
CPU and took 8–10% less time. They still took about 2.5 times as long as DBOS.
These local timings do not measure recovery after a crash.

In eight separate pairs with statement tracing, the local crawl went from 224 to
207 median client statements. Both versions made 38 checkpoint calls. Time with
one or more writes in flight went from 19.35 to 16.10 ms. The initial history read
took 1.32 and 1.37 ms. This crawl starts with empty history. The saved-page benchmark
above measures the work a replacement worker faces.

The local CPU profile shows where to look next. Of 9,133 parent and 7,820 new
samples excluding idle and program frames, `encode` appeared on 316 and 69 stacks,
`decode` on 136 and 27, and the activity placement module on 675 and 350. The
history index in `replay/steps.ts` appeared on only 30 and 25. The interpreter
still walks the workflow and compares instruction identities. The walk appeared on
578 and 544 stacks. These counts overlap and cannot be added to estimate latency.
With leased activities, SQL compilation appeared on 455 of 9,253 parent stacks
and 242 of 9,366 new stacks. The worker still has to acquire independent leases.
To investigate the remaining time, start with query construction and driver
writes. Removing replay checks would risk accepting a different request under
an old answer.

## From submission to the first page

Suppose the crawler saves page A and dies while reading B. A replacement still has to claim the run,
load A and retry B. We can cut waits for PostgreSQL while retaining those decisions.

1. **Submit.** Look up the request key. For a new root, send the policy lock and insert
   together. Use `RETURNING` to get the saved run. Capacity checks can still roll back
   the submission. Duplicates must still match the saved request.
2. **Activate.** Check for an empty compute path while locking the host. Send the capacity
   lock and slot count together. Send creation of missing scheduling nodes and the charge
   together. Each statement still runs in order. A competing worker waits for the lock
   before counting free slots.
3. **Read.** Send timeouts, host and run locks, the lease check and the saved steps in
   one Postgres.js batch. Discard unguarded rows. A copied claim cannot start the read.
   Hosts with compute ancestors still take ancestor locks first.
4. **Checkpoint.** Reuse one compiled insert per claim, with separate parameters for
   each page. Each answer still commits separately. The lease, path and budget are checked
   for every write. A lost reply can leave a saved answer. A remote request without a
   saved answer can run again.

### Paired comparison against PR 207

Node 26.15.1 on Apple M1 Pro, PostgreSQL 17.9 on loopback, DBOS SDK 5.9.0. Two fresh databases
ran revision 10. The parent (`80e4480e`) and candidate alternated which went first for each
adapter in the task order. Both passed all title and call-count checks for 128 jobs per build.
Times are median second jobs in eight fresh processes. The DBOS adapter was unchanged.

| Workload | Mode | Before (ms) | After (ms) | Faster after |
| --- | --- | ---: | ---: | ---: |
| Chain | Rebuild | 555.0 | 566.3 | 3/8 |
| Chain | Resume | 519.1 | 507.5 | 7/8 |
| Chain | Utils local steps | 43.0 | 36.6 | 8/8 |
| Chain | DBOS local steps | 13.8 | 13.8 | 4/8 |
| Crawl | Rebuild | 283.0 | 252.2 | 5/8 |
| Crawl | Resume | 250.0 | 235.3 | 5/8 |
| Crawl | Utils local steps | 52.2 | 47.6 | 5/8 |
| Crawl | DBOS local steps | 20.7 | 20.2 | 4/8 |

The local chain took 15% less time, the crawl 9% less. The remaining ratios to DBOS were
2.66× and 2.35×. The local crawl ranged from 41.3 to 65.4 ms. It won five pairs, so do not
assume a speedup on every crawl. The rebuilt chain was 2% slower. The activity modes pay
for independent leases.

Eight further paired crawler profiles with `--statements` measured the median client reply
(`submitMs`) at 5.09 then 4.57 ms. Submission to the worker receiving its claim (`activationMs`)
fell from 13.34 to 10.23 ms. Both start before submission. The following history read (`historyMs`)
fell from 2.22 to 1.33 ms. Time with at least one checkpoint in flight fell from 23.33 to 16.02 ms.
Both committed 38 instructions. These intervals overlap and include scheduling and driver costs.
An earlier trial before batching the three prerequisite pairs had slower median activation
at 29.82 versus 20.87 ms, despite faster history reads.

### Check the combined workflow and Context changes

A separate `mise run bench:workflow` on a fresh local PostgreSQL 17.9 database ran
128 jobs on Node 26.15.1 with DBOS 5.9.0. Every job returned the expected titles and
made one call per item. The 96 Utils runs all matched the byte and instruction totals
recomputed from stored history.

| Median second job, eight processes | Utils local steps | DBOS local steps | Utils / DBOS |
| --- | ---: | ---: | ---: |
| 32 sequential steps | 31.1 ms | 13.2 ms | 2.36× |
| 25 pages, up to two reads at once | 41.0 ms | 17.8 ms | 2.30× |

Both runtimes measured faster here. Use the paired comparison above to estimate
the effect of the workflow changes. This run checks the combined branches without
isolating the cost of Context. The crawler used 40.7 ms of process CPU for Utils
and 23.3 ms for DBOS. Those values exclude PostgreSQL CPU. The [client profile](#find-cpu-work-in-the-client) above follows up on these measurements.

## Earlier local results for revision 10

Apple M1 Pro, Node 26.15.1, PostgreSQL 17.9 on loopback, DBOS SDK 5.9.0.
Both builds returned every expected title with one handler call per item.
For the paired comparison, use a separate empty database for each build on the same server.
For each adapter in [the task's order](../../.mise/tasks/bench/workflow.sh), run both builds
before moving to the next adapter. Alternate which build goes first. Each build produces 128
jobs. Check each file with `node bench/workflow/comparison/report.ts <samples>`.
The parent (`f8b6928e`) ran revision 9 and the changes (`21156d7a`) ran revision 10.
Each time is the median of eight second jobs. The last column counts how often the
new build finished first. DBOS ran unchanged on both databases.

| Workload | Mode | Before (ms) | After (ms) | Faster after |
| --- | --- | ---: | ---: | ---: |
| Chain | Rebuild | 432.9 | 410.9 | 6/8 |
| Chain | Resume | 365.5 | 363.9 | 4/8 |
| Chain | Utils local steps | 47.8 | 34.8 | 8/8 |
| Chain | DBOS local steps | 12.7 | 13.3 | 4/8 |
| Crawl | Rebuild | 323.6 | 230.6 | 8/8 |
| Crawl | Resume | 267.1 | 217.6 | 8/8 |
| Crawl | Utils local steps | 62.0 | 44.2 | 8/8 |
| Crawl | DBOS local steps | 15.7 | 15.9 | 1/8 |

The local crawl took 29% less time. The gap to DBOS narrowed from 3.9× to 2.8×.
The chain took 27% less time and narrowed from 3.8× to 2.6×. The resumed chain
of leased activities split four wins each. The paired runs compare all three
changes together and cannot assign a speedup to any one change.

### Separate runs of the standard task

Each row reports medians for the second job from each of eight fresh processes.
The parentheses show the fastest and slowest of those eight jobs.

| Workload | Mode | Generator starts | Wall ms (range) | Node CPU ms | RSS MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| 32 sequential operations | Rebuild | 33 | 471.9 (431.4–2259.7) | 416.2 | 175.1 |
| 32 sequential operations | Resume | 1 | 458.2 (413.8–688.5) | 394.5 | 150.6 |
| 32 sequential operations | Utils local steps | 1 | 41.0 (32.0–55.4) | 43.1 | 135.8 |
| 32 sequential operations | DBOS local steps | 1 | 13.6 (12.2–16.4) | 9.1 | 133.8 |
| 25 HTTP pages | Rebuild | 14 | 229.7 (223.9–238.3) | 224.9 | 166.4 |
| 25 HTTP pages | Resume | 1 | 213.3 (203.9–223.8) | 207.9 | 165.5 |
| 25 HTTP pages | Utils local steps | 1 | 46.2 (42.4–52.4) | 51.5 | 153.8 |
| 25 HTTP pages | DBOS local steps | 1 | 16.3 (15.0–17.1) | 20.6 | 149.2 |

Each crawl reached two simultaneous reads. In a separate run of the same command at
`f8b6928e`, the local crawler took 60.6 ms (48.0–120.8) and the local chain took
50.3 ms (36.4–59.1). The new local medians were 24% and 19% lower. DBOS also
moved from 22.0 to 16.3 ms on the crawler. The ratio stayed near 2.8×. Its
chain took 13.5 ms before and 13.6 ms after. Utils took about 3.0× as long
in the second run. A resumed chain of leased activities went from 396.7 to
458.2 ms. The table retains the slowest rebuild, including the 2.26 s outlier.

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

The worker reuses the SQL for a claim. Revision 10 reads the current instruction count and
history bytes from the locked run. The triggers update those totals in the same transaction
as the history row. This adds a run update for each change and keeps long histories out
of the budget lookup. The job also pays for submission, fair scheduling, finalization
and the client’s observation interval. The comparison includes all of those costs.

### What changed in the budget lookup?

The following diagnostic measures just the PostgreSQL read. It excludes the lease
check, trigger write, commit and network. In one synthetic run, insert 100-byte
instructions with a distinct path and commit each separately. At each size compare
a count and sum over instructions plus the event and progress sums with a lookup
of `instruction_count` and `history_bytes` by namespace and run ID. Both queries
returned the same totals. Times are medians of five alternating
`EXPLAIN (ANALYZE, BUFFERS, TIMING OFF)` executions on a warm database.

| Instructions | Recount (ms) | Read run (ms) |
| ---: | ---: | ---: |
| 32 | 0.018 | 0.003 |
| 1,000 | 0.108 | 0.004 |
| 10,000 | 0.922 | 0.004 |

Transaction boundaries matter. In a separate trial that inserted all 10,000 rows
before committing, the lookup took 0.855 ms and touched 2,541 buffers. After
individual commits it touched three. Avoid using one large transaction to model
separate checkpoints. See the [upgrade check](../workflows/16-operations.md#check-history-totals-after-an-upgrade)
to compare saved totals with the underlying rows on an existing database.

### Original breakdown before the activation changes

Four separate profiles with `--statements` gave these median intervals for local
steps. The intervals are independent medians and can overlap other work.

| Workload | Checkpoints | Before first (ms) | Writes in flight (ms) | Between writes (ms) | After last (ms) | Total (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Chain | 32 | 11.77 | 13.65 | 3.82 | 4.49 | 34.40 |
| Crawl | 38 | 11.50 | 17.75 | 10.18 | 3.54 | 43.54 |

The crawler commits 25 reads and 13 map instructions. The first interval includes
submission, worker activation and the first read. The last includes finalization and
client observation. The [paired profiles](#paired-comparison-against-pr-207) separate submission, activation and the history read.
The run trigger now wakes result waiters after commit, with a 10 ms fallback poll
in this benchmark. A faster wake cannot eliminate the cost of the commits themselves.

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
