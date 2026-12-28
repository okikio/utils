# Storage

A person closes a draft and expects the saved title to be there when they return. Save one current value for that
job. Use a queue when you need to keep accepted requests until a worker can pick them up. Use workflow storage when
a replacement worker also needs to know which steps already completed. Each stores a different answer to the
question “what must still be here when this caller leaves?”

## Install

Use native JSR imports in Deno or use the JSR CLI in an npm-compatible project. If you install from npm directly,
configure the [JSR compatibility registry](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for packages that depend on other JSR libraries.

```sh
deno add jsr:@okikio/storage    # Deno
npx jsr add @okikio/storage     # JSR in an npm-compatible project
npm install @okikio/storage     # npm registry
```

Import the package as `@okikio/storage` after installing it. Select an adapter that your runtime provides when an
example uses host-specific APIs. [Run an example in your own project](https://github.com/okikio/utils/blob/main/docs/05-runtime.md#run-a-portable-example-in-your-own-project).

Here, **persistence** means that an acknowledged write is retained by the selected backing store. A JavaScript memory
store lasts only as long as its process. PostgreSQL retains committed rows independently of a worker process. Neither
choice saves an arbitrary JavaScript stack or a live browser object. Store portable values and recreate live connections
under a new owner when recovery requires them.

These adapters are alternatives for different kinds of state, not a setup sequence. Saving a draft does not need a
queue. A queue can stand alone without a workflow. A workflow store already owns its workflow queue. Choose one row in
the task table below; add another kind of state only when it serves a separate application need. Database credentials,
namespace and payload contract remain explicit because guessing them could connect unrelated users or incompatible data.

Choose a [storage task](#choose-a-storage-task) below when you need a queue, a workflow, or a transactional message rather than one saved value.

## Reopen a saved value through a different owner

From the repository root, run `mise run prepare` once. Save the complete block as the named `.ts` file and run
`mise exec -- deno run saved-title.ts`. These examples use workspace imports; they need no published package or network service.

A snapshot store is independent of a queue or workflow. Reusing this memory slot preserves its value across local
owners, not process restarts.

```ts runnable=saved-title.ts
import * as state from '@okikio/context/state';
import * as stores from '@okikio/storage/state';
import * as schema from '@okikio/schema';

// This store outlives each state view, but its data still belongs to this
// process.
const store = stores.memory();
{
  await using draft = await state.open({
    store,
    contract: 'draft.v1',
    value: schema.string(),
    initial: () => '',
  });
  await draft.set('Saved title');
}
// Reopen the same contract after the first view closes; the store supplies the
// saved snapshot.
await using restored = await state.open({
  store,
  contract: 'draft.v1',
  value: schema.string(),
});
console.log(restored.reader.get());
```

```text output
Saved title
```

The same operation is described in the [focused guide](./state/README.md), including its ownership rules and failure
behavior.

## Choose a storage task

| Reader task | Start here | Persistence boundary |
| --- | --- | --- |
| Restore an editor draft or cursor | [State adapters](./state/README.md) | Memory preserves local owner changes; Web Storage or SQL can survive process loss. |
| Recover an invoice another executor abandoned | [Queue contract](https://github.com/okikio/utils/blob/main/packages/scheduler/queue/README.md), then [SQLite on one machine](./queue/sqlite/README.md) or [PostgreSQL](./queue/postgres.ts) | SQL retains claims and results; business writes still need repeat-safety. |
| Resume a multi-step accepted command | [Complete PostgreSQL workflow](./workflow/postgres/README.md) | Saved steps, timers, receipts and cleanup belong to Workflow's own queue. |
| Publish a consequence of a business write | [Transactional outbox](https://github.com/okikio/utils/blob/main/docs/storage/outbox.md) | The business row and message commit together; delivery can repeat until the sink acknowledges. |

Persist Context state, Scheduler queues, and Workflow execution through explicitly selected adapters.

| Import                              | Responsibility                                                                                     |
| ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| `@okikio/storage`                   | Type-only Queue and Workflow store contracts; no database driver is imported.                      |
| `@okikio/storage/state`             | One shared memory slot and the Context snapshot/store types.                                       |
| `@okikio/storage/state/web`         | Supplied Web Storage with explicit single-writer or Web Locks coordination.                        |
| `@okikio/storage/state/postgres`    | Version-checked current snapshots through a borrowed PostgreSQL pool.                              |
| `@okikio/storage/actors/postgres` | [Persist actor mailboxes and receipts](./actors/postgres/README.md) through a borrowed PostgreSQL pool. |
| `@okikio/storage/session/postgres` | Persist resource-session authority using database time and serialized transitions. |
| `@okikio/storage/queue`             | The shared Queue and codec types for persistence adapters.                                         |
| `@okikio/storage/queue/postgres`    | PostgreSQL-backed claimed work, delays, retries, renewal, fenced completion and bounded retention. |
| `@okikio/storage/queue/sqlite` | [The same queue in SQLite](./queue/sqlite/README.md): a file, Cloudflare D1, a Durable Object or a browser. |
| `@okikio/storage/workflow`          | Type-only execution/client store contracts.                                                        |
| `@okikio/storage/workflow/postgres` | PostgreSQL workflow history, receipts, outbox, inspection and recovery.                            |
| `@okikio/storage/workflow/postgres/admin` | Admin routes for a workflow UI: read views and audited controls, served as a Web Fetch handler. |
| `@okikio/storage/outbox/postgres` | Bounded transactional messages, leased delivery and renewal, metadata inspection, audited redrive and retention. |
| `@okikio/storage/outbox/effect` | Stage an effect in that transaction and deliver a bounded batch through trusted, idempotent handlers. |

The PostgreSQL adapters borrow an application-owned Postgres.js pool. Apply `migrate({ database })` explicitly, then
`open(...)` with a namespace and versioned payload contracts. Construction issues no SQL. The application closes the pool.
Queue, state and Workflow views have their own disposal contracts. The outbox is an inert view with explicit operations,
no polling loop and no close operation. Join its active calls before closing the pool; stopping a caller does not revoke
a dispatch lease or prove that a remote sink stopped.

For one draft, crawl cursor, or checkpoint, use `state.open` with a [state adapter](./state/README.md). The same reader
works with local and stored state, while saved mutations are explicitly asynchronous. A stored cell retains one latest
snapshot, exposes conflicts instead of overwriting another owner, and joins active storage work during disposal. Queue
claims and Workflow history retain their own contracts and persistence protocols.

## Decide what an interrupted write means

A connection failure is not proof that a write failed. The database may have committed before its acknowledgement
was lost. Repeating the write immediately can duplicate a business action or overwrite a newer decision.

```text
write requested
├── acknowledged → continue with its returned version or receipt
├── conflict → load current state and reconcile the competing change
└── connection lost or owner stopped → outcome may be unknown
    └── inspect the saved identity, version, or receipt
        ├── accepted result found → use that result
        ├── retry is permitted by the current contract → retry with that permission
        └── outcome still uncertain → report uncertainty; do not assume failure
```

For a snapshot, reload and compare the current value/version before choosing a replacement. For a queue or workflow,
inspect its receipt and current claim authority: a previous worker's identity does not grant a new lease. A business
side effect outside the transaction needs its own repeat-safe key or reconciliation. The
[stored-state guide](https://github.com/okikio/utils/blob/main/docs/context/state.md) explains save outcomes; the
[PostgreSQL recovery guide](https://github.com/okikio/utils/blob/main/docs/maintenance/07-recovery.md) covers host loss and recovery drills.

## Queue ownership and persistence

A namespace identifies one independently governed queue in the shared tables. Hosts opening it must agree on its
contract revision and admission/retention policy. This prevents accidental contract mixing; namespace strings do not
provide database authorization or tenant access control.

Admission and deduplication are atomic. PostgreSQL claims use row locks with `SKIP LOCKED`; SQLite claims are one statement, which holds its write lock. Both use database-clock leases and an exact
owner/token fence. Expired attempts can be reclaimed. Stale workers cannot complete, renew, retry or cancel another
attempt. Delivery is at least once: external effects need their own idempotency or transactional policy.

Inputs and outputs use explicit two-way codecs. Application values are encoded before storage and decoded after
retrieval. Persisted JSON is bounded, rejects implicit lossy conversion and defaults to 1 MiB per payload. The default
active capacity is 10,000 items, terminal retention is 10,000 rows/24 hours and each local view permits 1,000 waiting
operations. Pruning ends the retained deduplication window. Observer events are local notifications after commit, not a
persisted event stream.

The PostgreSQL queue runs its transactions with `READ COMMITTED` and leaves the pool's defaults alone. When it adds,
finishes, fails, cancels, or prunes an item, it locks the queue's namespace before locking an item. That order lets
one of these operations finish before the next applies the rules for keeping completed items. A claim, retry, or
renewal still locks its own item. If you submit the same admission key again, the queue returns the existing
reference without sending another `added` event.

Each prune removes at most 1,000 eligible terminal rows and skips rows held by external transactions. An explicit
`prune()` returns `more: true` when another pass is needed; release the external lock and repeat maintenance. Retention
can temporarily exceed its configured limit under those locks or a pre-existing backlog. Pruning never deletes active
work. Keep transaction callbacks short: terminal maintenance within one namespace waits for the current policy owner.

## Save a record and queue work

Use `const jobs = store.jobs(policy)` on a PostgreSQL workflow store.
`await jobs.submit(Job, input, options)` queues a job alone. To save a row
and queue work using its ID, give the store a stable key before it starts.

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

Handle failure outside `jobs.transaction`. The store rolls back rejected work.
After a lost reply, retry with the same scope, operation key and input. While the
run is retained the store returns its saved result without repeating the write.
Use `jobs.in(tx).submit(Job, input, options)` only inside an existing
`postgres.begin` callback on the same pool.

## Workflow receipts

Workflow history and transaction receipts use the same explicit wire/application distinction. A durable receipt stores
encoded data and a reopening client decodes it back to the declared application type, including authored Date codecs.
Workflow namespaces isolate stored identities; separately enforce authorization and tenancy in the application and
PostgreSQL policy.

Use [`store.fanout`](https://github.com/okikio/utils/blob/main/docs/workflows/11-events.md#start-several-runs-from-one-saved-event) to start several
subscriber runs together. A replacement worker can recover the same references after a lost response.

Read the [workflow persistence guide](https://github.com/okikio/utils/blob/main/docs/workflows/01-basics.md) and
[Scheduler queue guide](https://github.com/okikio/utils/blob/main/packages/scheduler/queue/README.md). The migration from `@okikio/postgres` is intentionally breaking;
use these exports and a fresh/versioned namespace when saved contract identities or wire history formats change.

## Construct a persistent queue without connecting

Construct and close a PostgreSQL queue adapter using a deliberately unreachable address. The constructor stays lazy, so
this program makes no connection. It demonstrates setup ownership, not a successful database deployment.

```ts runnable
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/queue/postgres';
import * as schema from '@okikio/schema';

// The application owns this lazy pool and must close it after its borrowers.
const database = postgresjs('postgres://fixture:fixture@127.0.0.1:1/example');

// This adapter borrows the pool; construction does not request a connection.
const jobs = postgres.open({
  database,
  namespace: 'example',
  contract: 'example-v1',
  input: schema.string(),
  output: schema.string(),
});

// Close the adapter before the shared pool it borrows.
await jobs.close();
await database.end();
console.log('Closed without connecting.');
```

```text output
Closed without connecting.
```

Postgres.js reads named `PG*` defaults while constructing a pool. The example runner grants those environment reads but
no network permission. Real queue operations require an application-owned connection and an explicit migration first.

## Database time representation

The PostgreSQL queue and workflow drivers borrow Postgres.js Date values where that driver's public contract supplies
millisecond timestamps. Queue decoding checks a finite epoch value and converts it to a Temporal instant; ordinary
workflow records serialize the driver Date at that integration point. Inspection paths that require microsecond ordering
select timestamp text instead and preserve all six fractional digits. Temporal validates their calendar values without
rewriting the saved cursor. Native Date interoperability here does not define process timing or lease authority;
PostgreSQL evaluates durable lease expiry.

## Choose what survives closing an owner

An editor snapshot, queued invoice, and workflow receipt retain different kinds of state. Choose their contract before
selecting memory, browser, or SQL backing.

Use State for one versioned snapshot, Queue for logical item claims, and Workflow for instruction and execution history.
Context, Scheduler, and Workflow remain the consumers of these stores.

Constructors do not migrate or connect implicitly. Borrowed SQL pools stay application-owned; a memory adapter does not
survive process loss.

## Choose an entry point

Use the table to find a focused import for the job you need. Contract links open the exact public source, including its
options and types.

| Import                              | Use it to                                                                  | Exact contract                         |
| ----------------------------------- | -------------------------------------------------------------------------- | -------------------------------------- |
| `@okikio/storage`                   | Import type-only persistence contracts without a database driver.                | [Contract](./mod.ts)                   |
| `@okikio/storage/workflow/postgres` | Persist workflow jobs, progress, and receipts through a borrowed SQL pool. | [Contract](./workflow/postgres/mod.ts) |
| `@okikio/storage/workflow/postgres/admin` | Serve inspector views and operator controls to a workflow UI. | [Contract](./workflow/postgres/admin/mod.ts) |
| `@okikio/storage/queue`             | Select persistent implementations of the Scheduler Queue contract.         | [Contract](./queue/mod.ts)             |
| `@okikio/storage/queue/postgres`    | Persist claims and results in PostgreSQL; migrate explicitly before use.   | [Contract](./queue/postgres.ts)        |
| `@okikio/storage/queue/sqlite` | Persist claims and results in one SQLite database; migrate explicitly before use. | [Contract](./queue/sqlite/mod.ts) |
| `@okikio/storage/workflow`          | Use portable workflow-storage contracts without choosing a database.       | [Contract](./workflow/mod.ts)          |
| `@okikio/storage/state`             | Reuse a process-local snapshot slot across Context owners.                 | [Contract](./state/mod.ts)             |
| `@okikio/storage/state/web`         | Persist a snapshot in supplied Web Storage with an explicit writer policy. | [Contract](./state/web.ts)             |
| `@okikio/storage/state/postgres`    | Persist a version-checked snapshot through a borrowed PostgreSQL pool.     | [Contract](./state/postgres.ts)        |
| `@okikio/storage/types` | Import public types for this capability; this entry does not start work. | [Contract](./types.ts) |

Queue inspection and redrive implement the Scheduler Queue contract on PostgreSQL. Inspection reads metadata through
`(namespace, sequence)` and never runs application payload decoders. Redrive serializes source lookup, key reuse and
active-capacity admission with the namespace policy lock. It copies the saved input within the transaction; it does not
call the application or revive a claim. Apply `queue/postgres.migrate({ database })` explicitly before using this
revision: schema revision 2 adds redrive source metadata and the inspection index. Revision 1 upgrades atomically under
the migration advisory lock; future revisions reject. Roll back application code without downgrading the schema, or
restore from an application-owned backup. Adapter close leaves the borrowed database pool and retained jobs owned by the
application.

## Measure conditional snapshot replacement

The focused benchmarks measure 1–10,000 values; initialize, replace, reject stale version and read. The benchmark
compares against three structured clones without validation/version arbitration. Memory slots lose data on process exit.
PostgreSQL collection is an explicit external-service lane.

From the repository root, run the package's tests before you collect timings:

```sh
pnpm --filter ./packages/storage --fail-if-no-match run test
pnpm --filter ./packages/storage --fail-if-no-match run bench
```

These commands use package-owned fixtures and development dependencies. The
[benchmark protocol](https://github.com/okikio/utils/blob/main/docs/benchmarks/01-running.md#choose-a-comparison-that-answers-the-question) explains fair
comparisons, raw report collection and the limits of local measurements.


The [physical PostgreSQL failover drill](https://github.com/okikio/utils/blob/main/docs/maintenance/07-recovery.md#recover-saved-work-after-the-database-writer-disappears)
checks saved snapshots, queue fencing and workflow receipts after a synchronously replicated primary is killed and its
standby promoted. With Postgres.js **4.0.0**, the interrupted transaction and queued queries reject inside the same process;
the existing single-connection pool reconnects. A late callback cannot write through its lost transaction or end the
replacement transaction. The drill preserves database logs, rejected-query outcomes and a promoted-database dump.

Use 4.0.0 for caller-owned pools too. Its parameter typing and array API differ from v3; read the
[upgrade and failover instructions](https://github.com/okikio/utils/blob/main/docs/maintenance/07-recovery.md#recover-saved-work-after-the-database-writer-disappears)
before changing an existing application. A reconnecting pool does not elect or fence database writers, and loss around
COMMIT can leave its outcome unknown. Reconcile saved identities and receipts before retrying a write.

A connection cap does not bound waiting work. The application owns its pool's Postgres.js `queue_timeout` and transport
failure detection. SQL timeouts apply only after connection admission and cannot run on a stopped database server.
The [admission and client-silence tests](https://github.com/okikio/utils/blob/main/docs/maintenance/07-recovery.md#keep-permission-alive-during-a-long-database-run)
keep those limits separate from claim expiry. Test-owned pools can close pending work on failure; borrowed adapters
leave that shutdown decision with the application.

## Persist resource session authority

`@okikio/storage/session/postgres` explicitly migrates a separate session schema and supplies per-reference atomic transitions using database time. It borrows the application pool; it does not own live resources. See [Resource sessions](https://github.com/okikio/utils/blob/main/docs/workflows/18-sessions.md) for acquisition, retention, expiry and recovery ownership.

The [continuous-write and lost-COMMIT-reply drills](https://github.com/okikio/utils/blob/main/docs/maintenance/07-recovery.md#keep-writes-running-while-the-primary-is-unavailable)
keep guarded writes active during promotion and verify that a rejected write can already have a committed receipt.
Use `target_session_attrs: 'primary'` for the tested Postgres.js 4.0.0 topology; its `read-write` selection can admit
an unpromoted standby. Reconcile the original receipt identity under a current claim before repeating a SQL write.
The finite load cases do not establish a production capacity or multi-hour availability target.

The [lease and soak drills](https://github.com/okikio/utils/blob/main/docs/maintenance/07-recovery.md#keep-permission-alive-during-a-long-database-run) separate recovery within a live lease
from replacement after expiry. Renew the host before its claims, and never revive expired permission by retrying a
write. The opt-in two-hour test checks exact receipts while renewal and bounded recovery scans continue through one
physical promotion. It exercises an explicit store-level renewal loop; `workflow.serve()` cancels an attempt when
automatic renewal fails. Read the guide before applying the test's retry policy to a service.
