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
Compaction reduces receipt payload storage while preserving admission keys, so it cannot reopen admission on a full actor.

Revision three adds receipt compaction and the repair audit. It upgrades both earlier revisions without rewriting
existing addresses, state, receipts, or pending turns. Drain older workers before switching revisions and run `migrate`
before starting new clients and workers.

The default lease is 30 seconds. Workers can choose a finite lease from 1 ms to 60 seconds. The adapter's independent
`statementTimeoutMs` bounds individual PostgreSQL statements inside write transactions and defaults to 5 seconds.
A handler fault blocks that head. `blocked`, `repair`, and `history` support audited retry and skip decisions on
the observed generation. `compact` removes selected finished bodies while preserving keys, fingerprints, and outcomes.
The optional `outbox` setting joins effects to actor settlement on the same database. Run the outbox migration and open
the relay with the same namespace and bounds. See [Actor effects and operations](../../../../docs/workflows/21-actor-effects.md).

The [typed statements](./statements.ts) and [rendered SQL](./statements.sql) show the lock order and predicates.
