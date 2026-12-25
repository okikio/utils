# Keep an actor's work queue on SQLite

Use `@okikio/storage/actors/sqlite` when workers can share a local SQLite file. The same file holds each actor's
state, work queue and replies, so your process can exit and another worker can finish the next turn.

```ts runnable
import { DatabaseSync } from 'node:sqlite';
import * as actors from '@okikio/workflow/actors';
import * as schema from '@okikio/schema';
import * as sqlite from '@okikio/storage/actors/sqlite';

const Counter = actors.define({
  kind: 'counter',
  version: '1',
  state: schema.number(),
  message: schema.number(),
  reply: schema.number(),
  initial: 0,
  receive(total, amount) {
    return { state: total + amount, reply: total + amount };
  },
});

using database = new DatabaseSync(':memory:');
sqlite.migrate({ database });
const store = sqlite.open({ database });
const counter = actors.open(Counter, { store, scope: 'demo', id: 'cart-42' });
const ticket = await counter.submit(2, { key: 'cart-42:add-1' });
await actors.step(Counter, { store, scope: 'demo' });
console.log(await counter.status(ticket));
```

```text output
{ type: "committed", reply: 2 }
```

Use a local file path to recover after process exit. The application opens, migrates, and closes each connection.
Use ordinary number results for SQLite integers. With independent connections on one host, WAL can let reads
continue during a write. SQLite still grants one writer at a time for the file. Keep synchronous database work on an
appropriate worker when it could delay request I/O. Configure a bounded busy timeout at connection setup and handle
a busy error by retrying admission with the original key or by looking up the original ticket after an uncertain reply.
[SQLite WAL](https://sqlite.org/wal.html) · [SQLite isolation](https://sqlite.org/isolation.html)

A Cloudflare Durable Object refuses `BEGIN` and has its own transaction. Pass it as `atomic`, and wrap `sql.exec` in
`prepare` and `exec`:

```ts
const { sql } = this.ctx.storage;
const database: sqlite.Database = {
  prepare: (text) => ({
    get: (...values) => sql.exec(text, ...values).toArray()[0],
    all: (...values) => sql.exec(text, ...values).toArray(),
    run(...values) {
      sql.exec(text, ...values).toArray();
      return sql.exec('SELECT changes() AS changes').one() as { changes: number };
    },
  }),
  exec: (text) => sql.exec(text).toArray(),
  atomic: (operation) => this.ctx.storage.transactionSync(operation),
};
```

Each actor allows 256 ordinary pending commands, with one additional place available for a due scheduled command.
Compaction drops old reply payloads and keeps their command keys. Retrying the same key still finds the original
ticket. Its status is `expired` after its reply is compacted.
An operator can inspect and repair blocked work. Effect staging currently requires the PostgreSQL actor store and outbox.
For a workflow calling a SQLite actor, keep the external work on the workflow side and use its saved ticket to recover.

## Keep the same ticket after replacing a browser Worker

Can a browser reload or replace its Worker without losing the command? Keep the
SQLite database on native OPFS, open it in a dedicated Worker, and hand the
connection to `sqlite.fromWasm` before calling `migrate` and `open`. The SQLite
transaction saves the state and receipt together. After reopening the file, the
same actor ID and command key recover the original ticket.

The app owns the SQLite Wasm dependency and its VFS policy. SQLite's `opfs` VFS
requires cross-origin isolation. Check VFS availability before opening the
store, and keep the connection inside its Worker. The `@okikio/opfs` package can
manage snapshot and transfer files alongside this database. Its SQLite driver
stores files **in** a database, while the SQLite VFS puts the **database itself**
on browser storage. [SQLite VFS options](https://www.sqlite.org/wasm/doc/trunk/persistence.md)

Can another Worker open a copy of its saved state? Export a consistent snapshot
through the SQLite Wasm API and save those bytes with `openFileSystem` from
`@okikio/opfs`. To recover a copy, use that filesystem's `readFile` and SQLite
Wasm's import operation before opening the destination. This preserves actor
IDs, command keys, and receipts in one file. It gives you a restore artifact.
Keep one writer for the live work queue until the application can fence its old route.

See [work queues, workflow handoffs and sharding](../../../../docs/workflows/24-actor-work.md).
