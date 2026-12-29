# Resume a crawl from links saved before a crash

Start at `index`. It links to `details` twice and to `guide` once. Following the links leads back to
pages you have seen. A successful crawl saves three titles, visits each page once and returns both
reader slots. Kill the worker just after it saves the index and a replacement can still find both
pages from that first receipt.

## Run it

Use the [checkout setup](../../README.md#work-on-the-repository) and a disposable PostgreSQL 18.3 database.
Set `DATABASE_URL` to its connection URL. Run these commands from the repository root with Node 26 on your path.

```sh
node examples/crawl-saved/main.ts prepare
node examples/crawl-saved/main.ts start
node examples/crawl-saved/main.ts inspect
```

`prepare` installs the workflow schema and creates `crawl_pages` in the current PostgreSQL schema.
Keep the same search path for setup, the worker and inspection. A different search path can select
a different table even on the same database. The first line from
`start` gives you the accepted run ID. That means the database has the request. Wait for `completed` with
the same ID and a `result` of `{"visited":["index","details","guide"]}`. The last two pages can finish
in either order. Run `start` again within one hour. You should see the same ID and no new `saved` lines.
To try another independent run, set a new `CRAWL_NAMESPACE` before
starting and inspecting it.

You can replace the Node coordinator with Deno. For a local database, the following command still uses Node for
the short-lived reader. Grant subprocess access only when you trust the reader and the Node executable.

```sh
deno run --frozen --allow-env --allow-read --allow-net=127.0.0.1 --allow-run=node examples/crawl-saved/main.ts start
```

## Decide whether to restart

`inspect` reads the saved pages, unfinished runs, unconfirmed launches and slot counts without starting a worker.
The reads can observe different moments during a running crawl.

| What you see | What to do |
| --- | --- |
| Three pages, empty `pending` and `launches`, two free slots | The example finished. Compare the run ID on all three pages with your accepted ID. |
| A pending run and no unconfirmed launch | Run `start` again in the same namespace. Allow the five-second claim lease to expire. Polling finds the work even if the old worker missed a notification. |
| A launch still listed after the worker disappeared | Keep the slot reserved. The supervisor may have lost the child's close event. A PID lookup or a timeout cannot prove the launch has stopped. |

The local supervisor cannot recover a lost close event after its own death. It deliberately leaves that case
unresolved. A production controller must be able to find the exact launch, prevent delayed starts and attest to
a permanent stop. Follow the [external capacity guide](../../docs/workflows/16-operations.md#keep-a-slot-while-an-external-process-may-still-be-running)
before implementing that operation. A 30-second client timeout only ends the wait.

## Who schedules a page?

[The workflow](./crawl.ts) rebuilds a small set of seen pages from recorded results. Each round asks for
at most two concurrent readers. The map returns results in input order, so the fastest reader cannot change
the next round. Each page name is a stable key. The duplicate link and the cycle add no work.

```ts
function read(page: Page) {
  return activity.request(Read, page, { key: page });
}

// Inside the workflow generator, batch starts as ['index'].
const results = yield* workflow.map(batch, read, {
  key: String,
  concurrency: 2,
});
```

PostgreSQL keeps the pending activity jobs. A worker claims a job, renews its lease while running and
makes at most three attempts per page. The worker has two activity slots. The shared `site` limit also
caps live reader processes at two across workers. A lease expiring makes work recoverable but cannot
prove that a process stopped.

[The worker](./worker.ts) checks for a receipt before launching [the reader](./reader.ts). It reserves a
slot, runs a fixed local file reader and confirms the stop on close. It writes the page and saves its
title and links in a receipt in the same transaction. A crash before commit can repeat the read. A crash
after commit lets the next attempt return both the title and the links without launching a reader.
Version 2 changes the recorded result and the submission key. Finish version 1 runs with their original worker.

## Which transaction saves the page?

[The worker](./worker.ts) imports the adapter explicitly.

```ts
import * as sql from '@okikio/sql/postgres';
import { executor } from '@okikio/sql/postgres/postgresjs';
```

Inside `store.transaction`, `transaction` is the driver's Postgres.js tag. The query builder expects
an object with a `run` method, so `executor(transaction)` wraps the tag. It neither checks out another
connection nor begins another transaction. Passing the pool here could let a page commit even if
saving the receipt fails.

With one activation slot, the PostgreSQL worker automatically keeps the root generator for one parked run on this worker. A healthy worker can resume
at the current round. Killing the worker deletes that optimization. The receipt still drives recovery.

## Reproduce the crash

[The recovery test](../../tests/workflows/consumers.test.ts) kills Node just after the index transaction
commits and resumes the run under Deno. It checks the three saved titles, counts exactly three reader
launches across the restart and a repeat submission, and checks both slots are free. The count catches a
wasted read that a unique constraint on the page table would hide.

With Docker, run the consumer suite against a disposable database from the repository root.

```sh
mise run db:fixture -- mise run test:postgres tests/workflows/consumers.test.ts
```

If you already have a disposable database, set `UTILS_TEST_DATABASE_URL` and run the inner
`mise run test:postgres tests/workflows/consumers.test.ts` command. This exercises local files and
subprocesses. A remote browser needs a provider that can confirm a stop after the worker disappears.

## When to use a separate queue

For these three pages the workflow store already queues every activity. Sending a second message for
each request would add a failure window between storing the request and sending the message.
Use [a leased queue](../../packages/scheduler/queue/) for work that needs a claim, retry and completion
without a workflow result. The [PostgreSQL adapter](../../packages/storage/queue/postgres.ts) has its own
transaction boundaries.

For a large site, keep the frontier in application tables. Insert discovered links under a unique
`(crawl, url)` key in the same transaction as the parent page and receipt. Claim bounded batches by host.
Keep bodies in object storage. Return small references and counts to the workflow. Finish only when no
producer can add links and no ready, leased or delayed work remains. The in-memory set here is safe
because the accepted page names form a fixed list. A map constructs every request before it limits
execution, so passing a million URLs would still cost memory for a million requests.
