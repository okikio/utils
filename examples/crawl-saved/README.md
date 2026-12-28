# Resume a two-page crawl after a worker stops

This example reads the titles of two bundled HTML files. One worker accepts the crawl, starts one local reader
at a time and records each title in PostgreSQL. A replacement can finish the same crawl without inserting the first
title twice. Use this example to learn the recovery contract before adapting it to a real website.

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
the same ID and the two titles, “Field notes” and “Winter trees”. Run `start` again within one hour. You should
see the same ID and no new `saved` lines. To try another independent run, set a new `CRAWL_NAMESPACE` before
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
| Two pages, empty `pending` and `launches`, one free slot | The example finished. Compare the run ID on both pages with your accepted ID. |
| A pending run and no unconfirmed launch | Run `start` again in the same namespace. Allow the five-second claim lease to expire. Polling finds the work even if the old worker missed a notification. |
| A launch still listed after the worker disappeared | Keep the slot reserved. The supervisor may have lost the child's close event. A PID lookup or a timeout cannot prove the launch has stopped. |

The local supervisor cannot recover a lost close event after its own death. It deliberately leaves that case
unresolved. A production controller must be able to find the exact launch, prevent delayed starts and attest to
a permanent stop. Follow the [external capacity guide](../../docs/workflows/16-operations.md#keep-a-slot-while-an-external-process-may-still-be-running)
before implementing that operation. A 30-second client timeout only ends the wait.

## Follow one page

[The workflow](./crawl.ts) requests the index and details in order. [The worker](./worker.ts) first checks
for a saved receipt. When it needs a title, it reserves the shared slot and starts [the reader](./reader.ts).
The reader accepts only these two files and spawns no descendants. The worker confirms the stop after the
child closes. It then saves the page and its receipt in one guarded transaction. If the worker dies after commit,
the next attempt returns the receipt before starting another reader. A read interrupted before commit can repeat.

[The recovery test](../../tests/workflows/consumers.test.ts) kills Node at this commit boundary, resumes under
Deno and checks the saved rows and returned capacity. To run it, set `UTILS_WORKFLOW_TEST_DATABASE_URL` to a
disposable database and run `node --test --test-name-pattern="saved crawl" tests/workflows/consumers.test.ts`.
The test owns a separate application schema. It does not exercise remote websites or browser processes.
