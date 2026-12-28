# Put work on an actor's queue

A customer clicks Add twice. The cart should retain both commands and return the total after each addition. If the
second reply is lost, the customer should recover the same result without adding again.

Use the cart's **actor ID** as its stable identity. Use a separate **command key** for each Add. The first call to
`submit` saves the command in the **work queue** and returns a **ticket**. The ticket records its position. A worker
takes the first unfinished command and writes the new total and reply together. The store checks that the worker
still owns that position before it can commit.

```mermaid
flowchart LR
    Client["Customer or workflow"] -->|"submit by actor ID and command key"| Queue["Durable work queue"]
    Queue -->|"ticket with queue position"| Client
    Queue -->|"current head and lease"| Worker["Any eligible worker"]
    Worker -->|"fenced commit"| Write["State and reply"]
    Write -->|"look up by ticket"| Client
    Due["Scheduled command is due"] -->|"append behind existing work"| Queue
```

Use `counter.status(ticket)` for a single read or `counter.wait(ticket, { signal })` while the caller cares about the
result. Stopping a wait leaves the admitted command available to the worker. If the admission response disappears,
send the same payload and command key again to recover the ticket. A changed payload under the same key rejects.

## Schedule work for later

Return `schedule: { at, message }` from a turn to arrange one command for the same actor. For example, a cart can
schedule a reset after adding an item. The application supplies a deadline in Unix epoch milliseconds. The worker
continues polling even when external requests stop. When the store finds the command due, it gives it a queue
position after earlier work. A later ordinary submission follows it. The worker runtime and database load affect
when it actually runs.

Set `schedule: null` to clear a command that still has no queue position. Omit the field to leave the schedule alone.
If a reset has already joined the queue, send a new domain command if you want to change the cart's state. The older
`alarm` spelling still sets the same slot. Named timers, periodic jobs and future commands across several actor IDs
need a scheduler or a workflow with explicit keys and cancellation rules.

| Use | Owner |
| --- | --- |
| Work already accepted for this actor | The actor work queue, ordered by saved ticket position |
| One delayed command to this actor | The actor's scheduled slot and worker polling |
| Many independent jobs with worker concurrency policy | Scheduler or a durable Storage queue |
| A billing process that waits for a callback and then reserves inventory | Workflow history and activity results |

## Share databases and workers

Many actor IDs can share each database. Many workers can serve the queues in a shard. Route a work queue to its
authoritative store before accepting a command. The actor's ID and command key survive worker replacement.

One **logical actor** can group several partitions. A large workspace might have an import queue per source. Route
each source partition independently and use a workflow to gather the outcomes. Put state transitions that require a
single total order in one queue, or choose a database that can provide a transaction across the necessary data.
A filesystem abstraction supplies independent files and artifacts. Its ability to switch drivers does not supply
transactional ordering between SQLite files.

```mermaid
flowchart TB
    ID["Logical actor ID: workspace-32"] --> Route["Application routes by source partition"]
    Route --> A["Source A queue on shard 1"]
    Route --> B["Source B queue on shard 2"]
    A --> Workers["Shared pool of eligible workers"]
    B --> Workers
    Workflow["Workflow collects durable receipts"] --> A
    Workflow --> B
```

To move one queue, fence the old route, drain or expire its active claim, transfer state, receipts, scheduled work and
effects, then activate the new route. Verify that the old route cannot acknowledge a subsequent write. Until there
is a transfer protocol and a recovery test, only move workers while leaving each queue's storage authority fixed.

## Use an actor from a workflow

For an order workflow, use an activity to submit a stock reservation to one inventory actor. Derive the actor
command key from the logical workflow operation, such as `order-712:reserve:sku-9`. Return and persist the ticket
as the activity result. A retry after submission can recover the same ticket. In a later activity, read the durable
outcome or await it within a bounded deadline. Keep the wait short enough for the host lease and resume the
workflow using its own retry or event policy. Payment and email belong to the workflow or a durable effect relay.

An actor can also stage an outbox effect when its state commits. The PostgreSQL relay can use the effect key to
start a workflow idempotently. The workflow owns its history, and the actor store owns the actor's state and queue.
[Workflow basics](01-basics.md) · [Actor effects](21-actor-effects.md) · [Hosting](22-hosting-plan.md)

## Choose where the bytes live

SQLite is one local write authority with a durable file. PostgreSQL serves independent workers over the network and
can stage effects in the same transaction. `@okikio/opfs` is a candidate for storing large input files, snapshots
and transfer artifacts referenced by receipts. Its SQLite driver stores files in rows and its browser OPFS driver
uses browser storage. Before making either a queue authority, prove transactional admission and settlement, writer
exclusion, restart recovery, and eviction behavior on that exact backend. [OPFS driver and adapter contracts](https://github.com/okikio/opfs)

## Reproduce the timing sample

Run `mise exec -- node --test packages/storage/actors/sqlite/receipts.node.test.ts` to verify every receipt.
Run `mise exec -- node bench/actors-sqlite.bench.ts` to collect 24 samples. Each sample pre-admits 24 commands and times claim through commit
through four connections on one Node process. The first local run measured 7.82 ms p50 and 11.03 ms p95 for one
actor, and 7.80 ms p50 and 21.41 ms p95 for eight actors. The file still has one writer. Measure contention across
processes and admission and receipt latency separately before using these numbers for capacity planning.
