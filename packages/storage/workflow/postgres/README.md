# `@okikio/storage/workflow/postgres`

Someone submits a note for background saving. The worker can stop after completing a step but before the rest of
the job runs. Store the accepted job and its recorded progress in PostgreSQL so a compatible replacement worker
can continue from committed steps and use saved write receipts. The adapter supplies that job queue itself.

The application owns its Postgres.js pool, business SQL, authorization, and remote-write safety. The adapter borrows
that pool and owns the tables in `utils_workflow`. Importing it starts no worker, opens no pool, and runs no migration.

## What happens when a worker polls

An idle worker still checks its host generation in PostgreSQL. With Postgres.js it can
send the transaction timeouts and the queue check together. Only a live host without
compute ancestors can finish an empty scan there. If work might be ready, the worker
takes fresh locks and checks capacity before claiming anything. Another worker may
have taken that job in the meantime.

The store can reuse the SQL for the last deadline filter. Each call reads the database
clock and current jobs again. Submitting work, even from another process, needs no
cache invalidation. Each local step still commits separately.

## What a replacement worker reads

One activation reads the run's instruction paths, fingerprints and saved answers under its claim.
It releases the connection before running generator code. A changed key at an occupied position blocks
the run. Newly requested activities and children that the workflow awaits become visible together
when the store checks the claim again and records the wait. A competing completion wakes the run
even if it arrived between the read and the wait.

The snapshot lives for one activation. Limit its size with the workflow's instruction and history byte
budgets. Store large page bodies separately. Timers, event delivery, detached children, race winners and
cleanup registrations keep their own guarded writes. Remote effects still require receipts or a way to
check the provider's outcome. No schema migration is needed for this change.

## How a local read commits

The worker releases the database connection before running the read. On return, a worker
without compute ancestors can lock its live registration and the workflow run in one query.
A worker with ancestors locks them from the root down first. Both paths recheck the claim
against the database clock after acquiring the run lock.

With Postgres.js and the default Read Committed isolation, a local checkpoint can
send three statements in one round trip. PostgreSQL sets the timeouts, locks the host
and run, then conditionally inserts the answer. The last statement sees what committed
while the lock was busy. It reads two counters on the locked run. PostgreSQL updates them in the same
transaction as each changed instruction, event or progress report. Even a rejected or
rolled-back checkpoint leaves the previous totals intact. A duplicate returns the saved answer or reports a replay conflict.

Each page still commits separately. If the worker stops after page A commits while page B
is loading, a replacement reuses A and can repeat B. A lost reply also leaves the outcome
uncertain until replay. Choose reads that are safe to run again. For external writes,
use an idempotency key or a receipt that the provider can verify.
Other drivers and hosts with compute ancestors keep the explicit transaction path.
Both paths use the same schema.

## Save a job with a record

If the worker can do all the work, just queue it. Open the store once at service
startup after migrations and reuse a client for jobs with the same retry policy.

```ts
import * as postgres from '@okikio/storage/workflow/postgres';

await using store = postgres.open({ database, namespace: 'receipts' });
const jobs = store.jobs(policy);

const ref = await jobs.submit(ReadReceipt, input, { scope: accountId, key });
```

The store saves the job, its progress and its result. Often that is all you need.
A worker runs the handler later. Use the reference to check progress.

If a receipt must appear in the inbox as soon as the upload succeeds, save it
and queue one job together. Here `receipts.save` is your application function.
It uses the supplied transaction and returns the database-generated ID.

```ts
const request = { scope: accountId, key: `upload:${uploadId}`, input };
const result = await jobs.transaction(
  request,
  async ({ tx, submit, input }) => {
    const receipt = await receipts.save(tx, input);
    const job = await submit(ReadReceipt, { receiptId: receipt.id });
    return { receiptId: receipt.id, job };
  },
);
```

The store opens and closes the transaction. `submit` inherits the scope and key.
Await every write and let errors escape. A rejected callback or submission rolls
back both writes, even if you catch the submission error inside the callback.
Catch errors around `jobs.transaction`. If the connection drops during commit,
retry with the same request. A committed retry returns the saved result without
calling your function again. Concurrent requests wait for the first writer
for up to two seconds. On a lock timeout, retry the same request with backoff.
The store sets a five-second statement timeout and a ten-second transaction
timeout after checkout. These limits do not cancel JavaScript or time spent
waiting for the pool.

Choose a key unique to this operation and version in the account. Put every
value that affects the write in `input`. Changing the input or policy for a
retained key raises `admission_conflict`. A job submitted without a saved
answer cannot be adopted by a later transaction. Reusing that job key rolls
back the new writes. Return small, serializable values.
Pruning the run removes its saved answer. For longer protection, keep a unique
business key in your own table. Keep remote calls in the worker.

Already inside `postgres.begin` on the same pool? Use
`jobs.in(tx).submit(ReadReceipt, input, options)` there. The caller owns the commit
in that case. Passing a missing transaction throws `transaction_required`.
For another storage adapter use `workflow.client({ store, policy })`.

## From submission to the first step

A new submission gets the saved run from the insert itself. The policy limit check can still roll
back that insert. A duplicate reads the existing run and compares the request before returning it.

On a Postgres.js worker without compute ancestors, the first history read travels in one batch.
PostgreSQL locks the host and run before checking the current activation and reading the steps.
A replacement still loads every committed answer. A worker with compute ancestors takes their
locks in order first. Both paths release locks before the generator runs.

The worker compiles the insert once per activation. It supplies a fresh parameter list for each
page, so two pages can finish at once without sharing their answers. A cached query carries no
permission to write. PostgreSQL checks the claim and remaining budget again on every insert.

## Inspect the SQL

The adapter sends no SQL strings. Its tables, trigger functions and triggers are typed definitions in `schema/`, and
every statement is a named function in `statements/`, built with [`@okikio/sql`](../../../sql/README.md).
`statements.sql` holds their compiled SQL. The statement tests compare it and ask PostgreSQL to describe each one, so a
change to the SQL shows in review and a wrong column fails before it runs.

The adapter uses PostgreSQL `transaction_timeout` for its owned transactions. Run the complete repository tests with
PostgreSQL 18.3, which matches CI; a server without that setting rejects this workflow path. The separate state and
queue adapters have their own contracts and do not imply compatibility for this one.

[Drain workers before upgrading to schema revision 10](../../../../docs/workflows/16-operations.md#upgrade-the-schema-deliberately).
The normal `workflow.serve()` path registers the accepted policy fingerprints automatically. If you register hosts
directly, pass `policyHashes` in the last argument to `register()` and use the same list in `next()`. Omitting the
list keeps the old unrestricted behavior. An empty list accepts no jobs or workflow turns. Reusing a host ID
replaces its list and invalidates the old generation. Recovery still follows the database clock for all policies.

PostgreSQL can apply its own timeouts only after a transaction gets a connection and while the server can respond.
If your application supplies the pool, limit how much work can wait for a connection. Set Postgres.js
`queue_timeout` and decide how the client detects a broken connection. When you choose a lease duration, allow time
to get a connection as well as time to run the SQL.

The adapter does not close your pool to force a pending call to end. The
[recovery tests](../../../../docs/maintenance/07-recovery.md#keep-permission-alive-during-a-long-database-run)
check three different failures: work waiting for a connection, a paused server, and a worker whose write permission expired.

Start with [the background-work walkthrough](../../../../docs/workflows/01-basics.md). Then read the complete
[HTTP service](../../../../tests/workflows/scenarios/service.ts),
[worker](../../../../tests/workflows/scenarios/host.ts), [import](../../../../tests/workflows/scenarios/import.ts),
and [research](../../../../tests/workflows/scenarios/research.ts) consumers. The
[test guide](../../../../docs/workflows/07-tests.md) explains both process recovery and actual service/worker
containers.

## Save one accepted note and reopen its result

Start with one note before adding a multi-step workflow. The client first accepts a note command. `serve` starts a
worker that performs the write, and a receipt records its result in the same transaction. A newly opened client then
reads the saved result, using the reference returned at acceptance.

Think of the receipt as a saved answer to “did this job already write this note?” It is stored in the same
transaction as the note. If a connection drops after commit, a retry can read that answer before writing again.

```mermaid
flowchart TD
    Command[Accept the note command] --> Accepted[Commit source command and job together]
    Accepted --> Worker[Worker claims the job]
    Worker --> Permission[Check current claim inside transaction]
    Permission --> Check[Check the saved receipt]
    Check -->|Found| Result[Return the saved result]
    Check -->|Missing| Write[Commit note and receipt together]
    Write --> Result
    Result --> Reopen[New client reads the saved result]
```

The names in the program describe different jobs:

| Name | What it does here |
| --- | --- |
| `SaveNote` | Declares the input, result, and resources the activity needs. It does not write a note. |
| `SaveNoteLive` | Implements that declaration with SQL. The worker calls it. |
| `Store` | Declares a resource the activity can request. The resource collection supplies the open store view. |
| `Policy` | Sets queue limits, attempt limits, lease renewal, and retention for accepted work. |
| `client` / `worker` | The client accepts commands and reads results. The worker claims accepted jobs and runs activities. |

Use a **disposable PostgreSQL 18.3 database**, the Postgres.js version pinned in this checkout, and the pinned Deno host. The
example creates application tables and explicitly migrates `utils_workflow`; do not point it at a production database.
From the repository root:

```sh
mise run prepare
docker run --name utils-docs-postgres --rm -d -e POSTGRES_PASSWORD=example -p 55432:5432 postgres:18.3
```

Wait until `docker exec utils-docs-postgres pg_isready -U postgres` succeeds. Save the following program as `tests/save-note.ts`.
Run the command from the repository root.

```sh
DATABASE_URL=postgres://postgres:example@127.0.0.1:55432/postgres mise exec -- deno run --allow-env --allow-net tests/save-note.ts
```

The environment permission lets the program read its URL and Postgres.js read driver defaults; network permission lets
it connect to PostgreSQL. `open` borrows the SQL pool. `migrate` is explicit setup, and the outer `finally` closes that
pool only after worker/resource/store cleanup. In a deployment, run migration as a maintenance step before workers start.

```ts
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as resource from '@okikio/capability/resource';
import * as schema from '@okikio/schema';

// The application owns this pool. Close it after the worker and store views stop.
const url = Deno.env.get('DATABASE_URL');
if (!url) {
  throw new Error(
    'DATABASE_URL must select a disposable PostgreSQL 18.3 database.',
  );
}
const sql = postgresjs(url, { max: 4, onnotice() {} });
const namespace = 'docs-save-note-v1';

// Describe where the activity can run and which borrowed resource it needs.
const Local = engine.define({ id: 'notes.local' });
const Store = resource.define<postgres.Store>({
  id: 'notes.store',
  description: 'Borrow the workflow store for guarded SQL.',
});

// This declaration checks input and output. The implementation below performs
// the write.
const SaveNote = activity.define({
  id: 'notes.save',
  version: '1',
  input: schema.object({
    id: schema.string(),
    title: schema.string({ minLength: 1 }),
  }),
  result: schema.object({ id: schema.string() }),
  placement: engine.require(Local),
  resources: [Store],
});

// Bound accepted work, retries, and saved data. Lease durations and deadlines
// are milliseconds.
const Policy = workflow.PolicySchema.parse({
  id: 'notes.policy',
  version: '1',
  limits: {
    inputBytes: 4096,
    resultBytes: 4096,
    historyBytes: 16384,
    pendingRoots: 4,
    reservedSuccessors: 0,
    pendingChildren: 0,
    pendingFinalizers: 0,
  },
  claims: { leaseMs: 5000, renewEveryMs: 500, recoverEveryMs: 100 },
  activities: [{
    definition: SaveNote,
    maxAttempts: 3,
    deadlineMs: 20000,
    retry: 'transient',
    delay: { initialMs: 50, maximumMs: 500 },
    recovery: 'retry',
    requires: ['postgres.transactions', 'postgres.receipts'],
  }],
  workflows: [],
  successors: [],
  finalizers: [],
  retention: { dedupeMs: 60000, resultsMs: 60000, auditMs: 60000 },
});
try {
  // An explicit setup step for this disposable example, not import-time behavior.
  await postgres.migrate({ database: sql });
  await sql`create table if not exists utils_docs_commands(namespace text, id text, title text, primary key(namespace,id))`;
  await sql`create table if not exists utils_docs_notes(namespace text, id text, title text)`;
  let ref: workflow.ReferenceType;
  {
    await using store = postgres.open({
      database: sql,
      namespace,
      notifications: false,
    });
    const client = store.jobs(Policy);
    const input = { id: 'note-1', title: 'Summer trip' };

    // Commit the source command and its accepted job together. No activity runs
    // in this transaction.
    const request = { scope: 'account-1', key: input.id, input };
    const save = () =>
      client.transaction(request, async ({ tx, input: note, submit }) => {
        await tx`
          insert into utils_docs_commands values (
            ${namespace}, ${note.id}, ${note.title}
          )
        `;
        return await submit(SaveNote, note);
      });
    ref = await save();
    const repeated = await save();
    console.log('Same accepted run:', ref.id === repeated.id);

    /** Save the note once for this job and write key, including after a lost commit reply. */
    const SaveNoteLive = activity.handler(SaveNote, async (ctx) => {
      const database = await ctx.get(Store);
      const saved = await database.transaction(ctx.claim, {
        key: 'note-write-v1',
        input: ctx.input,
        result: SaveNote.result,
      }, async (tx, receipt) => {
        // A prior receipt means this insert already committed. Return it
        // without inserting again.
        const previous = await receipt.get();
        if (previous !== undefined) return previous;
        await tx`insert into utils_docs_notes values (${namespace},${ctx.input.id},${ctx.input.title})`;
        // The note and receipt commit together when this callback returns.
        return await receipt.save({ id: ctx.input.id });
      });
      return saved.value;
    });

    // The application already owns the open store. The activity borrows it.
    const binding = resource.borrow(Store, store);
    await using resources = await resource.open(binding);

    // Start the worker after setup and activity implementation. It claims the
    // accepted job.
    await using worker = await workflow.serve({
      store,
      resources: resources.collection,
      engine: Local,
      policies: [Policy],
      activities: [SaveNoteLive],
      hostId: 'note-host',
      shutdown: new AbortController().signal,
      pollIntervalMs: 100,
    });
    console.log(
      'Saved:',
      (await client.wait(SaveNote, ref, { signal: AbortSignal.timeout(30000) }))
        .id,
    );
    // Stop accepting local work and wait for active work before the scope
    // disposes its owners.
    await worker.drain();
  }
  // A new view reads committed state. This is owner reconstruction, not a
  // process-kill test.
  await using reopened = postgres.open({
    database: sql,
    namespace,
    notifications: false,
  });
  const reader = reopened.jobs(Policy);
  console.log(
    'Reopened result:',
    (await reader.wait(SaveNote, ref, { signal: AbortSignal.timeout(5000) }))
      .id,
  );
  const rows =
    await sql`select count(*)::integer as count from utils_docs_notes where namespace=${namespace}`;
  console.log('Business writes:', rows[0]!.count);
} finally {
  await sql.end();
}
```

Expected application output in this disposable database:

```text
Same accepted run: true
Saved: note-1
Reopened result: note-1
Business writes: 1
```

The first transaction saves the source command and accepts `SaveNote` together. The second matching submission returns
the same run. The worker later saves the note and its receipt in another transaction. The callback checks the receipt
before writing: when a replacement retries after that transaction committed, it returns the saved receipt rather than
inserting again. The receipt belongs to that logical activity job and key, not to every note with the same title.

Closing a store view and reopening it reads saved state without rerunning the activity. This program demonstrates
acceptance deduplication and owner reconstruction; it deliberately does not kill the process between write and result
publication. The [recovery suite](../../../../tests/workflows/recovery.test.ts) exercises that distinct crash window. Repeating
this script while the same command/result are retained reattaches to the same run. After pruning ends deduplication,
new acceptance can write again: production domain keys or retention policy must protect the intended business lifetime.

| Failure point | What remains | Recovery |
| --- | --- | --- |
| Before acceptance commit | Neither source command nor job from that transaction. | Retry with the same command key. |
| During note/receipt transaction | Both roll back. | A permitted replacement executes the write. |
| After note/receipt commit, before result publication | Note and receipt remain. | Replacement reads receipt and returns its result. |
| Old worker attempts a new guarded write after replacement | Old permission is stale. | Store rejects; it cannot replace the current result. |
| Remote API succeeds but reply is lost | SQL cannot infer that API's outcome. | Reconcile or reuse a receiver-owned idempotency key. |

Stop the disposable database after the example with `docker stop utils-docs-postgres`. No automatic retention loop or
container lifecycle is installed by the library.

The [transaction guide](../../../../docs/storage/workflow.md) explains the same note's commit boundaries and exact
receipt calls. [Connected consumers](../../../../docs/workflows/14-consumers.md) extend this model with process/thread
engines, standard progress and registered durable cleanup. The application remains responsible for authorization and
remote-write safety.

## Optionally check that construction stays lazy

For an import-safe start, construct and close a store without requesting database work:

Postgres.js reads its `PG*` environment defaults during construction. Deno must permit those named reads, even when the
connection URL is explicit. The example runner grants only the driver defaults and no network permission.

```ts runnable
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';

const sql = postgresjs('postgres://fixture:fixture@127.0.0.1:1/example');
await using store = postgres.open({ database: sql, namespace: 'example' });
console.log(store.namespace);
await sql.end();
```

```text output
example
```

## Execution and wake-ups

The [execution guide](https://github.com/okikio/utils/blob/main/docs/workflows/13-execution.md) explains the common
activity and workflow operations across local and durable hosts. It also covers saved parallel branches, relative sleep,
race cancellation, notification ownership, and crash tests. A PostgreSQL worker listens before scanning and keeps a
bounded fallback scan. `serve({ pollIntervalMs })` sets the maximum idle interval; its default is 1000 ms.
`postgres.open({ database, namespace, notifications: false })` selects polling for transaction-pooled connections. The
worker owns its notification session. The application owns its query pool and closes it after worker drain.

The first `jobs.wait` on a store opens one additional listener shared by all result waiters on that store. Each
run has a separate channel. An empty notice after commit asks the client to read the saved row again. The client
also checks when listening starts or reconnects, and polls after `intervalMs` if a notice goes missing.
With `notifications: false` it only polls. Use `await using store = postgres.open({ database, namespace })` to
close the listener at shutdown. Stopping a wait leaves the durable job alone.

### Who waits for whom

A claim or a submission locks only what it decides on, so unrelated work in one namespace runs in parallel:

| Operation | Waits for | Does not wait for |
| --- | --- | --- |
| `take()`, `takeBatch()` | Other claims by the same host; a shared node's free units only when another claim holds all of them | Hosts under other nodes; hosts under the same node while it has a free unit no claim holds |
| `accept()` | A submission with the same scope, definition and key; for a root run, other roots of the same policy | Submissions with other keys and other policies |
| `register()` | Registrations that save one of the same compute nodes | Registrations on other nodes |

A compute node with a `capacity` keeps one row per unit in the `capacity` table. A claim locks free unit rows with
`FOR UPDATE SKIP LOCKED` and writes its job into each unit it uses, so hosts under one node take different units at the
same time. Ordinarily the unit becomes free when that claim ends. Registration supports up to 65,536 units.

A child process may keep running after its worker loses the claim. To prevent overlap, [reserve the units before
launch and confirm the stop](../../../../docs/workflows/16-operations.md#keep-a-slot-while-an-external-process-may-still-be-running).
A replacement registration preserves these reservations. Unknown launches continue to occupy capacity.

A worker calls `takeBatch()` with `wait: false`. When every free unit of a shared node is locked by other claims, the
call rejects with `ExecutionError('capacity_busy')` at once, and the worker retries after 5 to 25 ms instead of
queueing behind a whole batch. `take()` waits for the lowest free unit instead.

With `wait: false`, PostgreSQL skips locked jobs before counting the batch limit. A worker can take a later
job or return an empty batch if all matching jobs are busy. A single `take()` can wait for the selected job.

A session borrow is a unit too. When a job's placement comes from `placement.session({ ...reference, borrows })`, the
session `session:<id>` gets one `borrow` unit row for each of its `borrows` when the job is saved. A claim locks
one free borrow with `SKIP LOCKED` after it locks the job's run, and never waits for one: when every borrow is held,
the candidate scan leaves the session's jobs out, so they cannot fill the scan and hold up other work. A lower
`borrows` on later jobs applies at once; the higher unit rows stay but no longer admit work.

### Fair order between tenants

A run's `scope`, such as `acme/sales/emea`, is a path in a tree, and every prefix of it is a tenant. A claim does not
take the oldest job of the namespace. It walks the tree from the root and, at each level, enters the child with the
smallest stride pass, so each child gets a share of the claims in proportion to its weight among the children that
have work. One tenant that queued 10,000 jobs first does not make another tenant's one job wait behind them.

```text
''                      root
└─ band:3               the priority band (1 to 5)
   ├─ acme              weight from the scopes table, 1000 when it has no row
   │  ├─ .              acme's own jobs compete with its child scopes as one more child
   │  └─ sales/.        the jobs of acme/sales
   └─ zed/.
```

Each claim reads which leaves have ready jobs in the host's lanes and the passes of the nodes above them, picks in
memory, and then adds each node's pass change in path order. Ready counts come from `jobs` on every claim, so nothing
can drift. A leaf whose jobs this host cannot take now (another host holds their runs, a session borrow is busy, the
placement does not match) is passed over for the rest of the batch. Every 16th pick of a store view takes the oldest
job that waited longer than 60 s, from any scope; `open({ fairness: { every, ageLimitMs } })` changes both, and
`every: 0` turns the sweep off. When a job settles, its charge moves toward the time it really ran, within bounds. When
recovery makes a lost claim's job ready again, the claim's charge is returned, so the job is charged once. The order
matches `@okikio/scheduler/fair` on the same input; a test checks this.

When a host has room for one job and more than 256 leaves are ready, the store first reads up to 256 charged
nodes and 256 scope policies in the namespace. This avoids sending thousands of paths back to PostgreSQL when most
nodes still have default values. If either read fills its limit, the store repeats that read for all relevant paths before
choosing a job. A partial result must never hide a pause or erase a tenant's charge.

### Limits on scopes and shared keys

```ts
await store.configureScope('acme', {
  weight: 2000,
  maxActive: 20,
  rate: { perSecond: 5, burst: 10 },
});
await store.configureScope('acme/sales', { paused: true });
await store.configureConstraint('host:example.com', { maxActive: 2 });
```

A scope limit applies to the scope's whole subtree in every band, so a child never exceeds its parent. `maxActive`
counts live claims read from `jobs`, so a settled or recovered job frees its place at once. `rate` is a GCRA limit on
starts: `burst` jobs may start at once after an idle period, then one every `1 / perSecond` seconds. A paused scope,
or one whose rate has no start due, is passed over for the whole claim. A constraint key limits the jobs that name it in
`constraints`, whatever their scope; a job whose key holds it is passed over and the claim tries the next job of the
leaf. A claim locks a limited scope or key row with `SKIP LOCKED` before it counts or spends it, so counts are exact
and two claims never wait for each other on one row. Fields left out of a policy go back to their defaults.

Locks are taken in one fixed order (policy, then key; host, then node units from root to leaf), so these operations do not
deadlock each other. One caller transaction that submits several runs takes their locks in call order. Two such transactions that submit
the same keys in opposite orders can deadlock. PostgreSQL then rolls one back with SQLSTATE `40P01`. Submit keys in a
stable order to avoid this.

## Run on another PostgreSQL client

`database` may also be any [`@okikio/sql`](../../../sql/README.md) database instead of a Postgres.js pool, such as
`database(pool)` from `@okikio/sql/postgres/pg` for a node-postgres pool, or the Drizzle or Kysely binding. The
store, `begin`, the inspector and the maintenance calls run the same statements on it. Two things differ:

- Domain SQL receives an `Executor` rather than a native Postgres.js transaction, so run it with `sql.execute(tx, …)`.
  `postgres.begin(db, async (tx) => client.in(tx).submit(…))` still admits work in the caller's transaction.
- The port has no `LISTEN`, so workers poll at `serve({ pollIntervalMs })`. `notifications: true` throws.

```ts ignore
import pg from 'pg';
import { database } from '@okikio/sql/postgres/pg';

const db = database(new pg.Pool({ connectionString }));
await postgres.migrate({ database: db });
const store = postgres.open({ database: db, namespace: 'imports' });
await store.transaction(claim, write, async (tx, receipt) => {
  await sql.execute(tx, sql.insert(notes, { id, value }));
  return await receipt.save(value);
});
```

## Control and inspection

Schema revision 2 adds persisted admission pause/resume, a committed operational timeline, bounded terminal-family
pruning, and bounded root continuation. Start with [operations](../../../../docs/workflows/16-operations.md), then the
[inspector API](../../../../docs/storage/inspection.md). `inspector({ database, namespace })` starts no background
work; each read is bounded and does not claim or renew a job. Run actual schema upgrades only after draining old
workers.

Inspection timestamps use four-digit UTC years and exactly three or six fractional digits. Temporal validates the
calendar and clock values while the schema retains the exact input text. Queue cursors can therefore preserve PostgreSQL
microseconds without a Date conversion. Ordinary Postgres.js reads still supply native Date values where the driver
promises millisecond precision; the adapter converts those values once when constructing its public record. It does not
reinterpret an arbitrary local-time string as a saved instant.

Worker polling, renewal cadence, recovery spacing, and scan-age readiness use monotonic host time. The first recovery
scan runs immediately, including immediately after host startup. PostgreSQL remains authoritative for persisted lease
expiry. A readiness `checkedAt` is a wall-time Temporal instant serialized with milliseconds, independent of those
elapsed scheduling decisions.

## Choose adjacent capabilities

Workflow owns the instruction and execution model; this adapter owns persisted jobs and receipts through a borrowed SQL
pool. Context State stores one snapshot, and Queue stores logical items without supplying an entire workflow engine.

The [package choice map](../../README.md#choose-an-entry-point) lists the other public entries and when to use them.

## Plan maintenance before applying it

`await migrationStatus({ database: sql })` reports the saved revision, this library's target revision, compatibility and
whether unexpired non-draining hosts exist. `await planMigrations({ database: sql })` adds a bounded authored install or
forward-upgrade step and `ready`. Both calls use read-only repeatable-read transactions and apply no DDL. A current
schema needs no transition. A future or malformed revision is incompatible; this library never proposes a downgrade. An
upgrade with live non-draining hosts reports `ready: false`.

The plan is an observation, not a maintenance lease. Drain workers and call `migrate({ database: sql })` explicitly;
that call obtains the migration advisory lock, repeats the revision/host checks and commits the complete migration
transaction atomically. Registration uses the same lock. Unrelated readers and older workers still require operational
draining. Concurrent external DDL can invalidate a read-only observation and cause a database error; refresh the plan
rather than treating an old `ready` result as authority. All calls borrow the application's pool and leave it open.

Schema revision 3 persists required placement, activity affinity, and compute generations. Revision 5 adds the
`capacity` units of compute nodes; workers fill them when they register again after the upgrade. Drain older workers
before the explicit upgrade. The [placement guide](../../../../docs/workflows/17-placement.md) explains ancestor budgets, inherited child constraints, executor replacement, and the trusted registration boundary.

Schema revision 4 adds the tables of fair scheduling. A run's `scope` is a partition path, such as `acme/sales/emea`,
and each level of it is a node of a fairness tree:

| Added | What it holds |
| --- | --- |
| `nodes` | One row per tree node (`band:3/acme/sales`): stride passes. Ready and active counts are read from `jobs`. |
| `scopes` | The policy of one scope path (`acme/sales`) in every band: weight and limits. No row means the defaults. |
| `constraints` | Shared limits that are not tenants, such as one target host. |
| `runs.priority` | The requested band, 1 to 5. Older runs read as band 3. |
| `jobs.leaf`, `lane`, `class`, `demand`, `cost`, `charged`, `constraints` | Where a job waits in the tree and what a claim charges for it. |

The upgrade reads every stored scope. A scope with no `/` is already a valid path and does not change. A scope that
breaks the path rules, such as `a//b`, becomes one percent-encoded segment (`a%2F%2Fb`). The upgrade stops and changes
nothing when a scope has no valid form (`scope_invalid`, for example `..`) or when its escaped form is the scope of a
run with the same dedupe key (`scope_conflict`). Rename that run's scope, then call `migrate()` again.

## Read further

Continue in the [numbered guide](https://github.com/okikio/utils/blob/main/docs/storage/workflow.md) for
composition, ownership, and failure behavior.
