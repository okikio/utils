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

Use `@okikio/workflow/actors/placement` to offer one queue per scope to a worker.
Set the tenant path independently of its storage scope. For example, place
`['shop', 'import', 'eu']` and `['shop', 'import', 'us']` under the same branch
so the import team's aggregate weight competes with the billing team's weight.
Each call to `step()` picks at most one queue and resolves its home just before
claiming work. The resolver may return a SQLite or PostgreSQL store.

A pick consumes one share even when the queue is empty. Back off when repeated
picks find no work. A single worker runs one pick at a time, and a replacement
starts a fresh fairness window. For fleet-wide quotas or fair sharing across
regions, the application needs a shared admission authority.

## Replace a worker

To change compute regions while keeping storage fixed, start a replacement
with the same routes and stop the old worker. After a lost worker's lease
expires, the replacement claims the same ticket under a new generation.
PostgreSQL rejects a commit using the old generation. From a workflow, read
the receipt via the ticket you already saved.

## Change the PostgreSQL home

The application owns the directory and its permissions. For a scope using
shard routing, run `migrate()` before serving traffic and install an active
row on its home with `changeRoute()`. Open each store with
`route: { scope, revision }`. Start at a positive revision and advance
it for every authority change. A PostgreSQL transaction checks the revision
before claiming or writing to the actor. Managed receipt reads check it too.

For an offline move, pause admission, stop or drain the source outbox relay,
and revoke the source route. Once revocation returns, copy the state, work
queue, retained receipts, schedules, repair history, and undelivered effects.
Activate the destination with a higher revision than the old active one and
publish that revision in the directory. Preserve the inactive row on the
source. Switch every pre-fencing worker to the new code before using
revocation, since older code does not check the route.

Treat `StaleRouteError` as a signal to resolve the scope again and use the
same ticket or admission key. A route change cannot tell you whether a
previous response was lost after commit. SQLite lanes support the same
placement worker. A SQLite file move requires an application-owned
exclusive handoff of the file and its writer.

Run the [workflow example](workflow.md) to submit a reservation, let a
placement worker commit it, and replay the workflow without submitting again.
Use the [queue guide](queue.md) to choose a storage home.
