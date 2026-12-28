# Keep a work queue in one SQLite database

Someone signs up, and you must send an email. If the process stops first, the email must still go out. This queue saves
the work in SQLite, so the next process finds it. You need no database server.

```ts runnable
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as queue from '@okikio/storage/queue/sqlite';
import { DatabaseSync } from 'node:sqlite';

// Use a file path, such as 'jobs.sqlite', to keep the work after the process stops.
using database = new DatabaseSync(':memory:');
await queue.migrate({ database });

await using ctx = context.create({ id: 'mailer' });
await using jobs = queue.open({
  database,
  namespace: 'email',
  contract: 'v1',
  input: schema.string(),
  output: schema.string(),
});

const ref = await jobs.add(ctx, 'ada@example.com', { key: 'welcome:42' });
const [claim] = await jobs.claim(ctx);
if (!claim) throw new Error('No work was found.');
await jobs.complete(ctx, claim, `sent to ${claim.value}`);
console.log(await jobs.result(ctx, ref));
```

```text output
sent to ada@example.com
```

It has the same methods as the memory queue and the PostgreSQL queue. The
[queue guide](../../../../docs/scheduler/queue.md) explains claims, leases and retries.

## Connect any SQLite

The queue needs one method: `prepare(sql)`, which returns a statement with `all(...values)` and `run(...values)`. Each
may answer at once or return a promise. Rows are objects, and integers are numbers. `node:sqlite` (in Node, Deno and
Bun) and `bun:sqlite` have this shape already.

It is the same shape that `@okikio/opfs/driver/sqlite` takes. So one connection can hold your files and your queue, and
this package does not install `@okikio/opfs`.

Every change is one SQL statement. SQLite runs a statement as a whole or not at all, so the queue never sends `BEGIN`.
That is why it also works on hosts that refuse transactions. Cloudflare D1 needs a few lines, because D1 binds values
in a separate step:

```ts
const database: queue.Database = {
  prepare(sql) {
    const statement = env.DB.prepare(sql);
    return {
      all: async (...values) => (await statement.bind(...values).all()).results,
      run: (...values) => statement.bind(...values).run(),
    };
  },
};
```

A Durable Object has its own private SQLite:

```ts
const { sql } = this.ctx.storage;
const database: queue.Database = {
  prepare: (text) => ({
    all: (...values) => sql.exec(text, ...values).toArray(),
    run: (...values) => sql.exec(text, ...values).toArray(),
  }),
};
```

A Durable Object sleeps when nothing calls it, and a sleeping object cannot poll. Set an alarm to start it again for
delayed work or for a lease that ended.

## Choose SQLite or PostgreSQL

Use SQLite when every worker can use the same database: one file on one machine, one D1 database, one Durable Object or
one browser. Use [PostgreSQL](../postgres.ts) when workers on more than one machine must share the work and there is no
such database. Do not share a SQLite file over a network drive, because its locks are not safe on many of them.

More than one process can use one file. Turn on write-ahead logging, so readers and the writer do not stop each other:
`database.exec('PRAGMA journal_mode = WAL')`.

## What happens when something fails

- **A worker stops.** Its claim ends with its lease, 30 seconds by default. Then another worker can claim the item. The
  first worker can no longer complete it.
- **The email was sent, but `complete()` did not run.** The item is claimed again. A queue cannot undo an email, so give
  the outside service a key that makes a repeat safe.
- **Another process holds the write lock.** The operation waits without blocking the thread, and tries again. Cancel the
  context to stop the wait. No other database error is tried again: a remote host can lose the answer to a statement
  that did run.
- **A saved input cannot be decoded.** The call fails, and every item that it claimed goes back with the same attempt
  number. If the process stops before that, the claims stay until their leases end.
- **The setup stops halfway.** Call `migrate()` again. Each of its statements is safe to repeat.
- **The limits do not match.** Every worker of a namespace must use the same `contract`, `capacity` and `retention`. A
  worker that does not gets a `PolicyConflictError`.

Old results are deleted when you add new work or call `prune()`. Between those calls, there can be more than
`retention.limit`.

SQLite's clock decides when a lease ends. Processes that share one file read the same clock.

Close the queue before you close the database. `close()` waits for operations that are active and leaves saved work in
place. The tables start with `utils_queue_`, so they can live in the same file as your own.
