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

## Read the measurements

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
