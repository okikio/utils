# PostgreSQL for Durable Actors

Use `@okikio/storage/actors/postgres` when several workers need to own turns for the same actors through one PostgreSQL
database. See the [Durable Actors guide](../../../../docs/workflows/20-actors.md) for a complete command and reply.

Application startup owns the pool. Run `migrate({ database })` in explicit setup under a role that can create the
`utils_actors` schema. Application and worker pools can then open the store with permissions to read and write its
tables. Each store borrows its pool. This example checks construction without connecting to PostgreSQL.

```ts runnable
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/actors/postgres';

const database = postgresjs('postgres://fixture:fixture@127.0.0.1:1/example');
try {
	const store = postgres.open({ database });
	console.log(typeof store.take);
} finally {
	await database.end();
}
```

```text output
function
```

PostgreSQL serializes competing admissions to one address and assigns the order as they acquire the actor row lock.
Workers skip locked heads and can advance independent actors. They calculate the next state outside the transaction.
The settlement transaction checks the exact head, generation and database-clock expiry under the actor lock before it
commits. There is no idle session or notification connection to close.

This schema accepts ordinary commands while fewer than 256 turns are pending. A due alarm has a reserved place and can
raise that total to 257. The store keeps each command key even after its reply is
compacted. Retrying an old key returns the same ticket and an expired reply instead of reapplying the command.
Command positions increase for the life of the actor. The database's integer range bounds the positions, while
the pending limit controls backpressure during normal operation.

Revision four removes the former 4,096 admission cutoff. The migration retains actor IDs, command keys, current
leases, and receipts. Stop workers on the old version, run `migrate`, then start workers on the new version.
If an old worker already blocked a turn at the former cutoff, inspect the blocked head and retry it after migration.

The default lease is 30 seconds. Workers can choose a finite lease from 1 ms to 60 seconds. The adapter's independent
`statementTimeoutMs` bounds individual PostgreSQL statements inside write transactions and defaults to 5 seconds.
A handler fault blocks that head. `blocked`, `repair`, and `history` support audited retry and skip decisions on
the observed generation. `compact` removes selected finished bodies while preserving keys, fingerprints, and outcomes.
The optional `outbox` setting joins effects to actor settlement on the same database. Run the outbox migration and open
the relay with the same namespace and bounds. See [Actor effects and operations](../../../../docs/workflows/21-actor-effects.md).

The [typed statements](./statements.ts) and [rendered SQL](./statements.sql) show the lock order and predicates.


## Fence a routed scope

Run `migrate()` on each home, then use `changeRoute()` to activate a revision for
a scope. Open an application or worker store with that same `{ scope, revision }`.
The transaction holds a shared route lock through actor admission, claim, or
settlement. Revocation takes the exclusive lock and waits for those transactions.
The inactive row keeps a stale source from accepting new writes after revocation. Receipt
lookups check the route and the saved result in one database snapshot.

Use the same ticket or command key after refreshing the route. A route-bound store
throws `StaleRouteError` for an inactive, missing, or changed route. Unrouted stores
can still inspect local receipts, but cannot write to a managed scope. Update
previous store versions before activating a fence. Outbox relay ownership and
moving data between homes belong to the application.
