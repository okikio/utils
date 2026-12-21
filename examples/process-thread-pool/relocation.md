# Move the order to a new writer

The order reserves stock before the original database route goes silent. The replacement worker must finish the
same order with seven items left, two boxes, and a single committed reserve command. The test moves the database
along with the work. Both database servers are disposable PostgreSQL containers.

## Run it

From the checkout root, use the repository's pinned Node and a working Docker context.

```sh
mise exec -- node --test tests/workflows/postgres/failover.containers.test.ts
```

The test prints a directory under `.tmp/tests/recovery/`. Read `regional-order.json` there. The direct SQL and
delayed-route controls each sample 20 warm `select 1` queries. Each recovery scenario runs one order. Set
`PACKING_ROUTE_DELAY_MS=0` to run through the same TCP proxy without its deliberate delay. The default adds
12 ms in each direction. This is a local experiment with two database servers and a controlled fault.

For the optional IPFS path, set `PACKING_IPFS_RPC` to a private **disposable** Kubo RPC origin. The test pins
a synthetic quote using `/api/v0/add` before admission. The replacement uses `/api/v0/cat` to retrieve the quote
by content ID and compares its bytes with the saved input. An offline Kubo node is enough for this check.
Delete the node or remove the pin when finished. The RPC endpoint should stay private.

## Measure three kinds of recovery

The packing role starts one subprocess before reporting ready. A checked packing request warms its thread.
The next attempt can borrow the same thread. If the subprocess disappears, the role retires it and a later
attempt opens a replacement.

- **Compute handoff.** Start the replacement before interrupting the first worker. Both connect to the same
  database. A planned move stops the source taking claims and returns its unfinished packing calculation as
  retryable. That status is saved before the replacement claims the job. After a confirmed crash, the process owner
  can end the old worker registration and let the replacement claim without waiting for the lease. The test verifies
  that the replacement uses its already-warm thread and picks up
  the same saved packing job. The cooperative operation applies to this repeatable calculation. An external
  side effect would need its own idempotency rule.
- **Planned database cutover.** The standby streams ahead of the move. The drill waits for it to replay the
  last observed WAL position, stops the old writer, verifies exit, then promotes the standby. New roles
  connect to the replacement writer. The clock starts when the old application route retires. The default
  failover test also covers a silent partition and forced writer loss.
- **Backup restore.** Restore a prepared archive into a fresh database after a state corruption drill.
  Measure archive creation, the restore command, and independent verification separately. This excludes
  transfer from another host and cannot recover writes made after the backup.

How can a packing thread move while PostgreSQL stays in place? The replacement Activity worker keeps its database
connection near the writer and sends just the packing input to a warm subprocess through the slow link. The subprocess
returns a box count. The worker uses its current claim to save that count, then the orchestrator finishes the order from
saved history. The remote thread receives neither the claim nor the connection string. The Actor's committed reservation
remains in PostgreSQL throughout.

```mermaid
sequenceDiagram
    participant D as PostgreSQL writer
    participant W as Replacement Activity worker
    participant T as Remote packing thread
    W->>D: Claim the saved packing job
    W->>T: Send quantity over the delayed link
    T-->>W: Return box count
    W->>D: Save the reply with the current claim
```

Run the comparison against a **disposable** PostgreSQL database. `crash` and `planned` select the two handoffs.
In the default `compute` path, `PACKING_ROUTE_DELAY_MS=12` delays the packing request and reply by 12 ms each way.
With `PACKING_HANDOFF_PATH=database`, the same delay applies to the replacement Activity worker's PostgreSQL connection,
and its packing thread is local to the worker. Both routes use a loopback TCP proxy. The HTTP endpoint is a drill fixture
that uses the existing packing protocol schemas and process channel. A deployment needs its own remote transport and
resource controls.

```sh
export UTILS_TEST_DATABASE_URL=postgres://localhost/packing_test
export PACKING_HANDOFF=planned PACKING_ROUTE_DELAY_MS=12
PACKING_HANDOFF_PATH=database PACKING_RUNS=7 mise exec -- node examples/process-thread-pool/handoff.ts
PACKING_HANDOFF_PATH=compute PACKING_RUNS=7 mise exec -- node examples/process-thread-pool/handoff.ts
PACKING_HANDOFF_PATH=database PACKING_TRACE_SQL=1 mise exec -- node examples/process-thread-pool/handoff.ts
PACKING_HANDOFF=crash PACKING_RUNS=7 mise exec -- node examples/process-thread-pool/handoff.ts
PACKING_HANDOFF=crash PACKING_RETIRE_ON_EXIT=0 PACKING_RUNS=7 mise exec -- node examples/process-thread-pool/handoff.ts
PACKING_PLANNED_CUTOVER=1 PACKING_ROUTE_DELAY_MS=0 \
  mise exec -- node --test tests/workflows/postgres/failover.containers.test.ts
PACKING_POSTGRES_BIN="$(pg_config --bindir)" \
  mise exec -- node examples/process-thread-pool/database-drill.ts
```

For compute, `packedMs` ends when the warm replacement computes the result, `committedMs` measures the
database's terminal write, and `completeMs` includes the client's observation. The database timestamps use a
single writer's clock. The role routes count PostgreSQL `ReadyForQuery` messages after authentication. These
are completed query cycles, inclusive of polling and transaction commands. Pipelining and extra protocol
messages can differ from the number of physical TCP round trips. Direct control and oracle connections are
outside those route counters. Backup and restore each have their own counters.

Turn on `PACKING_TRACE_SQL` in a separate diagnostic run. It counts statements sent by the replacement client
before and after `packing-computed`, grouped by the first SQL verb and first workflow or actor table. The trace sends
no SQL text or parameters to the parent. It includes concurrent polling and cannot attribute the full phase time to any
one statement. `cyclesAtComputed` counts completed PostgreSQL cycles on the replacement route up to the packing report.

## Recover after a confirmed worker exit

The parent records the exact worker registration returned by the store. After it observes that its own child exited,
it calls `store.leave(registration)`. PostgreSQL accepts the change for that registration's generation only. A
replacement registered under the same ID keeps its permission. The update waits for any write that already holds the
registration lock. Once the update commits, a late result from that registration is rejected. A write that committed
before retirement remains visible through its saved receipt.

Recovery can now find both abandoned Activity attempts and the old worker's advancing Workflow runs on its next scan.
It applies the saved retry policy to each Activity. An attempt with an uncertain external effect can still require
reconciliation. The Actor that reserved stock owns its command receipt independently, so Workflow recovery can read
the original reservation. The stale-completion test leaves the old worker alive, retires its registration, then lets
it really try to finish. The store rejects that result and the new worker finishes the same job.

`retiredMs` measures from sending the kill to committing the registration change. `beforeOriginalExpiry` compares the
terminal run write to the job lease recorded before the kill, using the database clock. Set `PACKING_RETIRE_ON_EXIT=0`
to measure the lease fallback. A network timeout alone is ambiguous. In a multi-host setup the control plane needs a
trusted exit event for the exact registration and access to the current writer. Otherwise lease recovery remains the
safety net.

The trials below alternated the two crash paths on the same machine and database. Each starts with warm workers,
one order and 12 ms of delay in each direction on the packing route. The 800 ms job lease stays the same in both
paths. Both completed the original job and independently verified one reservation.

| Recovery path                     | Runs | Median time to retire | Median client completion | Slowest client completion | Finished before original lease expired |
| --------------------------------- | ---: | --------------------: | -----------------------: | ------------------------: | -------------------------------------: |
| Wait for the saved lease          |    7 |                     — |                   968 ms |                   1351 ms |                                 0 of 7 |
| Retire the confirmed registration |    7 |                 10 ms |                   252 ms |                    257 ms |                                 7 of 7 |

## Follow the cutover

1. Run the order on the first writer with a synchronous standby. The Actor commits the reservation while the
   original Activity worker is still holding its result.
2. Drop traffic in both directions on the first worker route without closing the TCP sockets. A new reservation
   request stays unanswered through the observation window while an independent connection sees the primary is
   healthy. The standby rejects a write while it is read-only.
3. Close the old route and terminate the old writer before promoting the standby. The held request fails. A
   caller with the retired route still cannot submit after promotion. The operator owns the decision that the
   previous primary can no longer write. A network timeout by itself cannot establish that.
4. Start new workers against the promoted database. The reserve Activity reads the original command again.
   The packing worker sees the saved quote from before midnight and a different environment value. It uses the
   captured two-items-per-box value. Resubmitting the same order key with a revised quote is rejected.
5. Read the workflow result and query the promoted database independently. The test compares the original and
   final reservation rows and checks the stock balance. It records time to retire the route, time to a usable
   promoted writer, worker registration, reservation recovery, packing, and terminal result.

## Planned handoff with a delayed link

These local runs used Node 26.13.1 and PostgreSQL 18.3 on macOS arm64. Tests alternated the two routes with one order
per run and 12 ms added in each direction. Both threads were warm before each move. Timing started when the
original worker was told to drain. The final column counts only PostgreSQL traffic crossing the delayed route.

| Traffic on the slow link  | Runs | Median packing report | Median terminal write | Median observed completion | Slowest observed completion | Median SQL cycles on slow link |
| ------------------------- | ---: | --------------------: | --------------------: | -------------------------: | --------------------------: | -----------------------------: |
| PostgreSQL                |    7 |                876 ms |               1782 ms |                    1805 ms |                     2010 ms |                            119 |
| Packing request and reply |    7 |                115 ms |                196 ms |                     223 ms |                      562 ms |                              0 |

The traced claim phase sent seven job reads, seven run reads, three host reads, and the job
update and attempt insert. After packing, one trace showed 17 host reads, eight job reads,
eight run reads, updates to attempts, jobs and workflow instructions, and nine commits.
The durable worker uses these calls to choose the next job, check that it still owns the current attempt,
and wake the run after saving the reply. The trace also includes background polling. Moving the packing request
keeps those checks and writes beside the database. It does not reduce the number of queries the store needs.

In every run, an independent database connection found the same committed reservation row before and after
handoff. Stock stayed at seven, the client got two boxes, and resubmitting the order returned the original
run ID. The replacement finished the same job under a newer claim generation. Three separate hard-kill trials
on the compute route finished in a median of 955 ms and a maximum of 1006 ms. A killed worker
leaves its claim until it expires, with an 800 ms lease in this drill.

## Earlier warm-worker observations

These local runs kept the database fixed. Both workers had live threads before each move. The delayed
series added 12 ms in each direction on the replacement route only.

| Compute move                      | Runs | Median observed completion | Slowest | Median query cycles |
| --------------------------------- | ---: | -------------------------: | ------: | ------------------: |
| Cooperative move                  |    7 |                     183 ms |  184 ms |                 285 |
| Worker killed                     |    7 |                     993 ms | 1071 ms |                1075 |
| Cooperative move with added delay |    3 |                    1725 ms | 1770 ms |                1462 |
| Worker killed with added delay    |    3 |                    2387 ms | 2408 ms |                1484 |

In one planned database move the writer was ready in 339 ms and the order completed in
1227 ms. The new role route completed 634 query cycles.
A separate backup restore imported 66,442 bytes in 149 ms across
189 query cycles. Each database drill confirmed one reservation in the destination.

## Earlier partition and network observations

These are small local samples. The zero-delay control used the same TCP proxy and skipped optional Kubo.
The delayed run used 12 ms of added latency in each direction and checked the quote through Kubo.

| Observation                                           | Recorded result |
| ----------------------------------------------------- | --------------: |
| Warm SQL round-trip median, zero-delay proxy          |         0.54 ms |
| Warm SQL round-trip median, delayed proxy             |        27.18 ms |
| Delayed run, route fault to usable replacement writer |          635 ms |
| Fault to finished order, zero-delay control           |         3227 ms |
| Fault to finished order, delayed run                  |        10359 ms |
| Kubo read of the saved quote during replacement       |         20.5 ms |

A separate Bunny probe verified London (`UK`) and New York (`NY`) from runtime metadata. One cold HTTPS
request from New York to London took 239 ms. Eleven further requests had a 72 ms median and an 82 ms
maximum. This probes the real route through Bunny CDN. It does not measure a database query or a completed
order. The gap between writer readiness and order completion includes worker startup, claim recovery,
multiple database round trips, and the packing step. Use the elapsed stage records to find where to reduce
those costs.

## Bring your own storage

### Separate output bytes from permission to publish

The supervisor calls the Workflow store's `leave` method with the exact registration. An adapter that supports early
recovery must serialize that update with result commits, reject writes from the retired generation, and find unfinished
work from that generation even while its old lease is live. The Actor store has its own contract for claiming a message,
committing state and reply together, and replaying a command receipt. Retiring a Workflow worker does not end an Actor
claim owned by another worker.

- **PostgreSQL** supplies those Workflow operations in this drill. Many workers can use one writer and actors can
  share a database. Each actor ID still needs one authoritative route for its state and work queue.
- **SQLite or IndexedDB** could implement the same operations with a transaction that reads the current registration
  and saves the result together. SQLite would need all coordinating workers to reach the same authoritative database.
  IndexedDB can coordinate clients sharing one browser origin and storage partition. The hard-kill drill does not
  exercise either adapter.
- **OPFS or IPFS** can hold staged bytes or immutable artifacts. The application still needs an authoritative record
  of the current job generation and the accepted output. A filesystem path or a content address alone cannot reject a
  stale Workflow result.

### Example for MediaD

For a browser download that copies one file, MediaD's existing streaming and staging APIs are enough. A durable Workflow
becomes useful when a background export must finish after a tab, worker, or remote encoder stops. For an HLS export,
use one parent run for the request and child runs for independently retryable renditions. Each child inspects and plans
against a verified source representation, then selects a browser WebCodecs worker or a server encoder with the required
codec. A provider can own a pool or spawn threads. The Workflow worker keeps permission to save the outcome.

Use a per-asset Actor only when commands can compete, such as publishing a new revision while an earlier export finishes,
or cancelling a job while a provider sends a late reply. The Actor can record the accepted publication revision. The
encoder writes to a staging location unique to its attempt. A finalization step verifies the staged output and updates
the visible manifest through a generation-checked publication operation. A killed encoder can leave a staging object
for cleanup. It cannot make that object the current rendition. MediaD's `@media/recovery` can reuse inspected facts or
a finalized output when fresh representation evidence matches. An interrupted encode restarts unless the chosen format
and engine provide a verified restart point.

A representative integration test would export multiple renditions from the AVC/AAC fixture, kill an encoder after
writing segments, then kill the parent after one child records a finalized output. On a replacement process, change the
available engine and retry the publish command. Check that the manifest exposes one accepted revision, its segment
references decode, the completed rendition is reused when evidence matches, and the old attempt cannot publish. Time
claim replacement, encoding and publication separately. This is a proposed MediaD scenario. The packing drill proves
the Workflow claim and Actor receipt behavior on PostgreSQL.

### Storage contracts used by the drill

The application passes an [Actor Store](../../packages/workflow/actors/types.ts) to the actor and an
[ExecutionStore](../../packages/workflow/persistence.ts) to the workflow runner. The order and packing
calculation do not issue SQL. The database-specific assembly and the test's independent queries do.

| Use case                            | What the storage needs to guarantee                                                                                                                                                                                                                      |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Actor state and orders              | Admit one command per key, claim work with an expiry and a distinct owner, and commit state, reply and effects together. A late owner must be unable to commit after another owner takes over.                                                           |
| Workflow history                    | Save decisions, results and queued work with the guarantees in `ExecutionStore`. Recovery also needs to agree with live workers about who can advance the run.                                                                                           |
| Immutable attachments and snapshots | Keep bytes available by a stable reference. [The Artifacts interface](artifacts.ts) supports an injected implementation. Kubo is exercised over its HTTP RPC API.                                                                                        |
| Single-origin browser work          | IndexedDB has transactions that a local adapter can use. A browser adapter still needs claim and crash tests, storage retention handling, and an explicit rule for which tabs can write. Browser Cache Storage or localStorage can hold a copy or cache. |

IPFS content IDs identify bytes that can be stored and verified separately. This example keeps the transaction
that selects the authoritative result in the execution and actor stores. IPNS name changes do not supply that
transaction. A deployment that keeps large payloads in IPFS needs a retention and pinning policy and an
authoritative store that can commit the chosen content ID. An unpinned artifact can outlive or disappear
independently of the workflow's history.
