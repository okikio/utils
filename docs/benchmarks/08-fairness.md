# Fair claim load scenarios

`bench/fairness.bench.ts` measures the fair claim of the PostgreSQL workflow store against the load scenarios of the
scheduling plan. Each scenario uses a new namespace and prepares its jobs before the clock starts.

## Run

Select a disposable PostgreSQL database through `UTILS_TEST_DATABASE_URL`, then run all scenarios or name some:

```sh
mise run bench:fairness
mise run bench:fairness -- many hot
```

For a fresh GitHub runner, open **Actions → Measure → Run workflow**. Select the revision and enable
the fairness check. Download `claim-reports/fairness.json` from the run to inspect missed budgets.
If PostgreSQL interrupts a scenario, check the report for the statement and the **Check fairness budgets**
log for the database error. The default PR run compares claims against the base separately.

Run one benchmark process at a time. Two processes, or a test run that resets the schema, change the results.

Read `failures` first. The command prints the measurements for every selected scenario and exits with a
failure if any of these checks fail. Unexpected database errors stop the measurement immediately.

- At each queue size, the 50 single claims in `many.results[].one` must have a median at or below 5 ms and a
  p99 at or below 25 ms. With 50 samples the reported p99 is the slowest sample. Batch timings cover the rest of the queue.
- In `hot`, no claim or completion may run into a lock timeout. The report counts claims, distinct jobs and
  completions. Only a capacity conflict counts as `busy`. Compare throughput separately on the same host.
- In `weights`, each share must be within 5% of its target. In `tree`, every level must score at least 0.95.
- In `light`, compare the last light start to the ideal of 100 manually.

## Results of 2026-11-30

These numbers come from one local run: PostgreSQL 18.7 and Node.js 26.13.1 on a 2-core Linux sandbox, with the store
from the fair claim stack (lanes F3 to F5). They are not a CI result. Each scenario is smaller than the scenario
in the plan, because admission becomes slow as the backlog grows: every submission counts the live families of its
policy.

| Scenario | Shape | Result | Gate | Verdict |
| --- | --- | --- | --- | --- |
| Heavy and light | 1,500 jobs of `heavy`, then 50 of `light`; one host, batches of 16 | Last `light` job started at claim 101; alternating would start it at claim 100 | B starts within its fair share | Pass |
| Weights | Siblings with weights 1, 2 and 4; 288 claims | Shares 0.142, 0.285, 0.573 against 0.143, 0.286, 0.571 | Within 5% | Pass |
| Tree | 10 tenants × 5 departments × 4 teams; 800 claims | Jain's index 0.999 (tenants), 0.995 (departments), 0.973 (teams) | 0.95 or more per level | Pass |
| Many scopes | 100, 1,000 and 3,000 leaves with one job each | One-job claim p50 16, 38 and 88 ms; p99 33, 66 and 119 ms. Batch of 16: p50 95, 82 and 109 ms | p50 5 ms, p99 25 ms per claim | Fail |
| Hot rows | 32 hosts, one tenant, 1,600 jobs, batches of 16 | 136 claims per second; p50 1,168 ms and p99 2,347 ms per batch call; no lock timeouts | Below the cost of one charge per job, else F10 | Fail |

The ready-leaves read is not the cost in the many-scopes scenario. It took 0.4, 1.2 and 2.3 ms (p50) for 100, 1,000 and
3,000 leaves. The claim reads the stride state and the policy of every node above every ready leaf, then builds the
whole tree in memory, so a one-job claim grows with the number of leaves.

## What the failed gates mean

- **Many scopes (F9).** The plan's F9 stores backlog counters to replace the ready-leaves read. That read is cheap here,
  so stored counters alone do not meet the gate. The claim must also read the tree lazily: at each level, read only
  the children of the node it entered, with the `nodes_pick` index, as the plan's locked frontier describes. F9 should
  include both.
- **Hot rows (F10).** Every claim and every settle writes the band row and the tenant row. With 32 hosts on one tenant
  these rows serialize the commits. The plan's F10 per-host charge buffer applies here. Before this run, a settle wrote
  its correction first and held those rows for its whole transaction, and settles failed with lock timeouts; the
  correction is now the last write of the transaction, and that run saw no further timeouts. Check both timeout counts on each rerun.

## A namespace without statistics

Until 2026-12-25 `hot` stopped with a statement timeout in more than half of the runs. The load was not the cause.
PostgreSQL plans with the statistics of the last `ANALYZE`, and a namespace that is newer than them has none, so it
expected one row there. It then looked up a run by its namespace alone and compared the ID afterwards. A claim of 16
jobs read all 1,600 runs once for each job, and the end of an attempt read all jobs for each attempt.

The statements that follow a row to another one now hide the namespace in a function (`keyed()` in
`statements/shared.ts`), so PostgreSQL searches by the namespace and the ID. `tests/workflows/plans.test.ts` prepares
old statistics on purpose and fails when a join compares an ID after the read.

Nine runs of each version, three at a time in a new database, old and new in turn:

| `hot`, PostgreSQL 18.7, Node 26.15.1, 2 cores | Before | After |
| --- | --- | --- |
| Runs that finished | 4 of 9 | 9 of 9 |
| Claims per second, in the runs that finished | 143 to 162 | 128 to 182 |
| Median of a batch of 16 | 675 to 882 ms | 592 to 943 ms |

A run that finishes is not faster than before. It still waits for the band and tenant rows, as F10 above explains.

## Large path sets

A claim now binds more than 256 paths as one JSON object. Each path is a key with value `true`.
This keeps the number of parameters bounded even when a claim needs 65,536 paths. PostgreSQL can still
visit unrelated rows within the namespace, so compare a namespace with historical work to a fresh one.
The tree treats missing stride state as zero, which lets the query skip nodes whose pass and virtual time
are both zero. The tree hashes sibling paths only when both pass and age tie.

A local `many` run on the integrated stack with PostgreSQL 17.9 and Node 26.13.1 measured the following
single claims. The machine and database differ from the earlier Linux run. Use these values to locate
the remaining cost. They do not establish a portable speedup.

| Ready leaves | Median | p99 | Meets both targets |
| --- | ---: | ---: | --- |
| 100 | 4.99 ms | 14.87 ms | Yes |
| 1,000 | 11.40 ms | 17.30 ms | No |
| 3,000 | 19.54 ms | 26.20 ms | No |

At 3,000 leaves the ready query alone took 1.87 ms at the median. The claim still builds the full tree.
Repeat the same run after changing which children the claim reads, and rerun the weighted and nested
scope cases before accepting a faster selection order.

## Why a single lane matters

A worker that accepts one definition can read a leaf in claim order through `jobs_leaf_ready`. The index starts with
namespace, leaf and lane. The remaining columns order jobs by class, availability and ID. Check the full definition too.
The lane narrows the search and cannot establish that a worker may run a job.

To isolate this cost, prepare the 1,600 jobs from `hot`, analyze the jobs and runs tables and compare the candidate
statement with and without the lane predicate. Keep the same definition, leaf, policy, placement and limit of 16. Use
`EXPLAIN (ANALYZE, BUFFERS)` on disposable data because the statement locks rows. Check the number of returned jobs and
whether PostgreSQL sorts all eligible rows before applying the limit.

On PostgreSQL 17.9, three local samples with an exact definition check and no lane predicate took 336–365 ms. Each
scanned 1,600 ready jobs. With the lane predicate, the index returned 16 jobs in 0.139–0.154 ms. These are statement
times on one prepared fixture. They exclude worker contention, transaction setup, fair selection and settlement. A
worker serving several lanes may still need a sort.

The complete local run finished 1,600 distinct jobs without claim or settlement timeouts. It still missed the
single-claim latency budgets at all three sizes. At 3,000 leaves, the median was 26.10 ms and p99 was 280.27 ms. Keep
the full benchmark as the release check.
