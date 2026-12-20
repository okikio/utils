# Give tenants a fair share of actor workers

Can a quiet tenant run a turn while a bulk import fills the workers? Can a
replacement worker serve the same actor after a region loses compute? The
requests need different controls. Give each tenant access to worker slots,
and preserve one place that decides which writes to an actor succeed.

The application maps `{ scope, kind, id }` to a storage home and records the
storage home's region separately. Give a logical actor more than one queue only
where those partitions can commit independently. For example, a workspace
import can have one queue per external source. Two reservations that change
the same pool of stock need one ordering authority. Record the actor ticket in
a workflow activity if the workflow combines results from separate queues.

```mermaid
flowchart LR
    Request["Workflow activity submits by actor ID"] --> Route["Application selects storage home"]
    Route --> Store["Store saves a ticket and queue position"]
    Policy["Tenant hierarchy admits one worker slot"] --> Worker["Worker takes the next turn"]
    Store --> Worker
    Worker --> Receipt["Store checks lease and commits reply"]
    Receipt --> Request
```

## Share a worker pool within one process

Use `@okikio/scheduler/capacity/fair` to limit who can start work. Keep a path
such as `shop/import/eu` in the scheduler's scope so its prefixes also receive
capacity charges. The actor store's scope identifies the queue and is an input
to its authority check. An application maps between the two explicitly.

This example reserves one worker slot under a tenant path. Replace the example
callback with `actors.step(Definition, { store, scope: actorScope })`. Acquire the
slot before claiming a turn. If the worker has no capacity, work stays in the
database and no claim expires while the worker is waiting to start.

```ts runnable
import * as fair from '@okikio/scheduler/capacity/fair';

const pool = fair.create({ turns: 1 });
fair.configure(pool, 'shop/import', { maxActive: 1 });

async function oneTurn(scope: string, receive: () => string) {
  const permit = await fair.acquire(pool, { scope, demand: { turns: 1 } });
  try {
    return receive();
  } finally {
    permit.release();
  }
}

console.log(await oneTurn('shop/import/eu', () => 'slot returned after the turn'));
```

```text output
slot returned after the turn
```

The scheduler's permit covers compute and the database lease covers a write.
A local capacity pool cannot enforce a rate across multiple processes. For
that contract, coordinate shared capacity with a transaction-backed owner and
measure accepted starts for each tenant branch as workers change.

## Replace compute before moving storage

A replacement worker can take over a queue in the same storage home after the
previous claim expires. Record the route, actor ID, ticket, and claim generation.
On the stand-in worker, verify that the generation advanced and the stale worker
cannot commit. Then add a quiet tenant beside a hot tenant and record each
tenant's time waiting for a slot and age of the oldest accepted command.

Moving storage has a different acceptance test. Prevent the old route from
acknowledging writes, transfer state, work, receipts, scheduled commands and
pending effects, then activate the new route. Retry an old ticket against the
new route and verify the same receipt. A successful snapshot restore proves the
data can be opened. It leaves writer fencing and data placement to the
application's transfer protocol.

Use the [workflow example](workflow.md) to see the ticket go from one activity
to the next. Use the [queue guide](queue.md) to choose SQLite for a local storage
home or PostgreSQL for networked workers and an atomic outbox.
