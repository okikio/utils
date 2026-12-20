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

Each actor allows 256 ordinary pending commands, with one additional place available for a due scheduled command.
Its 4,096 retained admissions include compacted receipts so a long-delayed retry still finds the original position.
An operator can inspect and repair blocked work. Effect staging currently requires the PostgreSQL actor store and outbox.
For a workflow calling a SQLite actor, keep the external work on the workflow side and use its saved ticket to recover.

See [work queues, workflow handoffs and sharding](../../../../docs/workflows/24-actor-work.md).
