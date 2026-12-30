# Operate and test durable execution

An import has stopped moving. First inspect the saved run and its attempts. A paused run, an overdue wait, and a
failed worker may look the same to the customer, but they call for different actions:

| What you need to do | Start here |
| --- | --- |
| Find what the run is waiting on | [Inspect state, waits, and history](#inspect-state-time-progress-and-history). |
| Stop a run from taking new work while you investigate | [Pause the physical run](#pause-and-resume-a-physical-run). In-flight work can still settle. |
| Find out if a business write can be repeated | [Recover after a worker stops](./04-recovery.md). Check receipts before requesting repair. |
| Decide whether a new worker can take over | [Test the handoff](#test-a-worker-handoff) with a saved run and your real delivery guarantees. |
| Bring workers back after the database primary failed | [Recover after a PostgreSQL primary fails](#recover-after-a-postgresql-primary-fails). |

These controls use saved PostgreSQL state. Your application still owns the database pool, authorization, worker
deployment, log configuration, and business effects.

A **slot** is permission to keep one operation active, not a measurement of how much CPU it currently uses. Waiting on
a network call often uses little CPU, but the operation still holds memory, connections, or a browser. Releasing its
slot merely because it is awaiting I/O would allow more work than the configured resource budget.

Saved workflow waits behave differently. The runtime stores what it needs to resume, returns from the current worker
turn, and later rebuilds the generator from saved instruction results. The table distinguishes these two cases so an
operator can choose limits without assuming that a paused task has disappeared.

## What releasing work means

| Operation                                 | What remains live                                        | What survives process loss              | Capacity behavior                                                                                                     |
| ----------------------------------------- | -------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Await ordinary asynchronous I/O           | Activity invocation, its context, and borrowed resources | Only work already committed elsewhere   | JavaScript can service other I/O; the activity still occupies an admitted slot.                                       |
| Durably wait for a timer, event, or child | Saved instruction and run reference                      | The wait and committed step results     | The replay advance returns and releases its activation slot.                                                          |
| Pause a local Task                        | Its invocation and cooperative checkpoint gate           | No local stack or gate                  | The task retains its slot until it actually settles.                                                                  |
| Pause a saved run                         | Persisted admission flag                                 | Pause state and revision                | No new ordinary job or activation claims; already claimed work can settle.                                            |
| Cancel saved work                         | Cleanup and any currently stopping invocation            | Cancellation and required cleanup       | Permission is revoked according to the store contract; local capacity remains occupied until code and cleanup settle. |
| Continue a root chain                     | A new physical run and explicit new input                | The link, new input, and prior evidence | Fresh replay history; no suspended JavaScript stack is moved to another thread.                                       |

A synchronous CPU loop cannot be safely interrupted and resumed at an arbitrary instruction by this API. Place CPU work
in an explicit worker provider and divide long operations at application checkpoints. Killing a thread or process loses
its volatile state; recovery uses durable instructions and safe activity repetition. A progress counter is an
observation, not proof of a committed business checkpoint.

## Pause and resume a physical run

`client.get()` includes `control: { paused, revision }` on the PostgreSQL store. Use that revision for an operator
decision. The example assumes an already authorized `ref`, its `Definition`, and an existing durable `client`:

```ts
const before = await client.get(Definition, ref, { follow: true });
const paused = await client.pause(before.ref, {
  actor: operatorId,
  reason: 'Inspect a delayed source before starting more work',
  revision: before.control!.revision,
});

await client.resume(before.ref, {
  actor: operatorId,
  reason: 'Source recovered; continue queued work',
  revision: paused.revision,
});
```

The application checks whether that operator may control that tenant and run. An actor string records attribution; it
does not grant permission. The adapter validates the full reference, actor, reason, and expected control revision under
the owner lock. A stale revision fails with `control_conflict`. Repeating the desired state at the current revision is a
no-op. A change increments the control revision and records its operator attribution in the same transaction. It does
not change the attempt recovery epoch or invalidate an already permitted receipt transaction.

Pause is local to this physical run. Existing children and independent successors keep their own controls. Events can
arrive while paused, timers can become due, and already running activities can complete. Their saved readiness remains
available for resumption. Cleanup, finalization, and cancellation can progress while paused. Resume permits admission;
it does not repair a blocked run, reset an attempt budget, or revive a terminal run.

Once a continuation intent is accepted, cancellation returns `too_late`, including if its cleanup later blocks.
Supported activity cleanup can be retried through audited repair. Replacing a terminal failed cleanup child is an
explicitly unsupported operation: `repair_policy` preserves the evidence instead of claiming a successful repair.

`get()` reads a physical segment by default. `{ follow: true }` follows a bounded continuation chain to its current
segment. `wait()` follows those links automatically to the final result. Pause, resume, cancel, repair, and event
delivery act on the supplied physical reference. Read [continuation](./15-continuation.md) before combining those APIs.

## Inspect state, time, progress, and history

Construct an inert inspector with the same borrowed pool:

```ts
import * as postgres from '@okikio/storage/workflow/postgres';

const inspect = postgres.inspector({ database: sql, namespace: 'crawl' });
const run = await inspect.inspect(ref);
const attempts = await inspect.attempts(ref);
const waits = await inspect.waits(ref);
const progress = await inspect.progress(ref);
const history = await inspect.history(ref);
const queue = await inspect.queue({ scope: authorizedScope });
```

Each method reads one consistent view of the database in a read-only, repeatable-read transaction. The next page
opens a new transaction, so changes between pages can affect what you see. A page contains up to 25 rows by default,
or up to 100 if you ask for more. To use a cursor, keep the same operation, reference, and filters. See the
[inspection guide](../storage/inspection.md) for the exact method and cursor contracts.

Run metadata includes creation, material-update, and completion times, current lease and host, control revision, policy
identity, and continuation membership. Attempt metadata includes start, end, elapsed milliseconds, retry generation, and
outcome kind. Queue inspection reports counts for the selected scope/states and oldest accepted or time-due job ages.
Time-due jobs include paused runs and do not establish placement or capacity eligibility. `hosts()` is a separate
namespace administration operation; do not expose it through an ordinary tenant-scoped endpoint.

There are three observation channels with different guarantees:

- `client.watch()` presents the latest saved progress per job/effect. A reconnect reads current reports, but fast
  intermediate values may have been replaced. It finishes at a terminal, blocked, or continued physical segment.
- `inspector.history()` reads committed run, job, and operator transitions in per-run sequence order. Save its tail
  cursor to resume polling. Retention gaps fail explicitly. Migration creates a labeled baseline for old runs rather
  than inventing missing historical events.
- Existing telemetry supplies logs, spans, and metrics through application-configured LogTape and OpenTelemetry.
  Diagnostic logs and trace exports have their own destination, retention, and delivery behavior.

The operational timeline contains metadata, not copied inputs, results, or progress bodies. Inspector responses also
omit free-form failure and operator-reason text. Full progress values remain available through the existing authorized
client API. Timeline row storage is reported separately from the replay `historyBytes` budget. Long-lived runs can
accumulate operational history; measure that storage, use finite chains, and schedule terminal-family retention.

## Change fairness and work as an operator

The PostgreSQL store has controls for operators. Each one takes an `audit` of `{ actor, reason, revision? }` and
writes its audit row in the same transaction as the change. When you pass the `revision` you last read, the control
fails with `control_conflict` and changes nothing if someone changed the same thing since.

| Control | What it does | Revision it checks | Audit |
| --- | --- | --- | --- |
| `configureScope(scope, policy, audit?)` | Saves a scope's weight, limits, top band and pause | The scope's `revision` from `inspector.scopes()` | `changes` |
| `configureConstraint(key, policy, audit?)` | Saves a key's limits and pause | The key's `revision` from `inspector.constraints()` | `changes` |
| `drainHost(id, audit)` | Stops new claims on a host's current generation | None | `changes` |
| `rerun(ref, audit)` | Accepts a new run like a root run that completed, failed or was cancelled | The run's control revision | The old run's audit |
| `promote(ref, job, band, audit)` | Moves one ready job to band 1 (first) to 5 (last) | The run's control revision | The run's audit |
| `cancelWhere(filter, options)` | Cancels up to `limit` (at most 1000) unfinished runs under a scope prefix, oldest first | None; use `dryRun` to count first | Each run’s audit and a `changes` summary |

`configureScope` and `configureConstraint` still work without `audit`, for code that sets defaults at startup. Run
`cancelWhere` with `dryRun: true` first: it returns how many runs match, so you can check the filter before anything
changes. Each run is cancelled in its own transaction, so a run that ends meanwhile is counted in `late`.
Each cancelled run records the actor, reason and a `cancel:<batch ID>` action in the same transaction. The final
summary includes this ID in `detail.batch`. If a later cancellation or the summary fails, earlier cancellations
remain in effect. Check the run audits, then repeat the dry run. The filter may now include new arrivals, so check
the count and use a fixed `before` time when retrying a bounded group.

## Reserve capacity before running code

`worker.state()` exposes phase, total active work, activation/activity/finalizer counts and capacities, and per-engine
admitted counts, total capacity, and cleanup reservations. These counts include asynchronous policy validation and
unfinished cleanup. They are coordinator admission counts, not operating-system CPU or memory measurements.

The coordinator reserves a provider slot immediately after claiming a job, before asynchronous preflight. Previously,
the provider incremented its count only inside invocation, allowing two jobs into a provider configured for one slot.
The regression in `packages/workflow/serve.test.ts` holds the first invocation open and proves that the second job stays
queued until the entire first attempt settles.

PostgreSQL job selection skips locked owners before applying the candidate limit. A prefix of 32 locked owners can no
longer hide an available later job. Recovery also retains the earlier fixes that filter inactive parent runs before
limiting expired-claim and timer candidates. These are specific starvation repairs. They do not implement weighted
tenant scheduling, rate limiting, or preemption of running code.

When the service checks whether it can accept a new root run, it finds the namespace's live families once. It then
adds up their root reservations for the selected policy. A completed root still holds its reservation while a child
or continuation segment is live. Several live descendants of one root still count as one family.

This check does not change how the service handles duplicate commands. It avoids searching for live members under
each retained root, but it still adds up reservations for each new root. Measure that cost with your own run counts
and request rate.

## Keep a slot while an external process may still be running

Suppose two workers share one browser slot. The first loses its connection. Its lease expires, so it can no
longer commit a guarded write. That tells you nothing about the browser. Starting a second browser could now
exceed the memory limit. Use a reservation when that overlap is unsafe.

1. Give both workers the same bounded compute ancestor. In the activity, call
   `const id = await store.allocate(ctx.claim, 'browser')` **before** asking the controller to launch anything.
   Use the store that issued the claim. Retry a lost response with that same claim and provider. The store returns
   the same ID. A claim with no bounded compute owner fails with `capacity_required`. On `capacity_busy`, retry
   while the claim is valid. Never launch after an error.
2. Make the controller use that ID for one launch. It must deduplicate starts, stop all descendants and reject
   delayed starts after a stop, even if the stop arrived first. A PID can be reused. A provider that only knows
   PIDs cannot provide this guarantee.
3. Let the trusted controller call `store.confirmStopped({ id, provider: 'browser', evidence })` after it has
   verified a permanent stop. Use a stable, non-secret receipt reference of at most 512 characters. The controller
   can retry the same receipt from a new store in the same namespace. A different receipt or provider fails with
   `allocation_conflict`. Keep this operation behind application authorization. The database records the assertion
   and cannot verify an external stop itself.

When a worker disappears, read `store.allocations({ limit: 100 })`. Pass the last ID as `after` until the page
is empty. Restart each scan at the beginning to pick up concurrent launches. Each entry identifies the original
run, job, claim generation, host lifetime and bounded compute ancestors. Ask the named controller about the launch
ID. If its answer is unknown or it cannot prevent another start, leave the slot reserved. Cancellation, a missing
process in one inventory response, an expired lease and a request to stop are all insufficient evidence.

The inspector counts each occupied unit once. A valid claim can still hold the unit after a confirmed stop. A new
generation can keep the same units, but a resize that would discard one fails with `allocation_active`. A caller
that never reserves a unit keeps ordinary claim-based behavior. Session borrows, network effects and unrelated
workers outside the configured compute tree are outside this guarantee. Use a guarded transaction or the
recipient's idempotency key for the business effect.

Reservations and stop receipts survive run pruning. Budget for one retained row per reserved attempt. This version
has no automatic receipt expiry, since a late request must never reopen a stopped launch.

## Upgrade the schema deliberately

Schema revision 10 keeps each run's instruction count and retained history bytes beside its lease.
Stop writers, drain workers and run `migrate` before restarting them. Allow time to count and total
existing instructions, events and current progress reports. The migration fills both counters and
installs the triggers in one transaction. A failure rolls back the upgrade. Fix the cause and retry.

Each inserted instruction adds one to the count. Replacing a progress report charges only its change
in bytes. Deleting a row releases its charge. The saved rows still own replay. Keep the triggers
enabled and avoid truncating individual history tables. A committed terminal state, block or continuation
also sends a wake-up to clients waiting for that run. A dropped notice delays observation until the
next poll and cannot change the result.

Schema revision 9 adds `request_hash` and `request_result` to each run. They record the input and policy fingerprint and the callback result for
`jobs.transaction`. Drain workers and migrate before deploying the new clients. A deployment cannot
reconstruct answers for writes made with the former fourth argument to `jobs.submit`. Keep the
business table's uniqueness constraint across that transition. Pruning a run removes its request.

A transaction callback runs once per attempt until a commit succeeds. Use an async function and
await its SQL. A generator that pauses between writes would hold locks while waiting for a consumer.
Use `workflow.handler` for resumable steps. To update a UI, observe the resolved result after commit
or follow the worker's progress. Unsubscribing cannot undo a commit. Use an outbox for delivery that
must survive a crash between commit and notification.

For a single upload, use `await jobs.transaction(request, saveReceipt)`. This gives you the receipt
ID and the job reference as soon as the database commits. It can reject before commit, or after
commit if the connection drops before the reply. Retry an uncertain outcome with the same request
while its run is retained. Keep display errors outside that retry path.

The upload can finish while every worker is offline. Return the receipt ID and job reference
immediately if the caller only needs confirmation. Later, a screen can use that same reference to
read progress. Here `signal` belongs to the screen. Closing it stops polling while the worker continues.

```ts
const { job } = await jobs.transaction(request, saveReceipt);
for await (const snapshot of jobs.watch(job, { signal })) {
  renderProgress(snapshot);
}
```

For the extracted receipt, call `await jobs.wait(ReadReceipt, job, { signal })` directly.
It reads the saved result if the job already finished. A watch can skip updates or complete without
any reports, including when a worker fails. Never infer success from the end of a watch.

If an existing stream needs the upload acknowledgement itself, use
`Observable.from(pending)` from `@okikio/observables` on the promise returned by `jobs.transaction`.
Each subscriber sees the same single result or error. Subscribing does not start another transaction,
retry it or report worker progress.

Schema revision 8 adds a nullable allocation ID to capacity units and a separate table of launch and stop receipts.
Existing jobs keep their claim-based behavior. A migration cannot discover processes already launched outside the
store. Stop those processes before relying on reservations.

If upgrading from revision 6 or earlier, revision 7 records the policy fingerprints each worker accepts. It also copies the original fingerprint to
each pending job so queue scans can filter by policy before fetching runs. Allow time for that update on a large
backlog. Drain workers and stop old admission and maintenance processes before upgrading.
Call `postgres.migrate({ database: sql })` from an application-owned
maintenance entrypoint. No import or `open()` call migrates data.

When you restart workers, keep the exact definitions and policies for existing runs available until their work,
including timers and cleanup, has finished. You can start separate worker pools for different policies. Test one
run under each policy before withdrawing a pool. A migration preserves queued work. It does not reopen runs
that were already blocked. For those, [restore the binding and request repair](04-recovery.md).

Migrations serialize using a database advisory lock. A current revision returns without DDL, so repeating the call does
not drop and recreate triggers while workers hold rows. A future or invalid revision is rejected before schema changes.
An actual upgrade refuses live, non-draining registered hosts. New worker registration shares the migration lock and
checks the schema version before it publishes capacity.

This is an explicit maintenance upgrade, not a rolling mixed-version deployment protocol. Existing old workers do not
know about the new registration guard. PostgreSQL lock timeouts bound actual DDL acquisition, and the migration
transaction rolls back on failure. The library does not implement downgrade or database backup/restore orchestration.

Legacy terminal rows receive migration-time `finished_at` values when their true completion times are unavailable. That
conservatively starts a fresh preservation window. Legacy progress timestamps similarly indicate observation at
migration, not recovered historical report times.

### Check history totals after an upgrade

Run this once during maintenance if you need to verify the backfill. It scans all retained history
in one snapshot and counts each row once. On a large installation, allow for the extra database load.

```sql
with history as (
  select namespace, run, bytes, 1 as instruction from utils_workflow.instructions
  union all
  select namespace, run, bytes, 0 from utils_workflow.events
  union all
  select namespace, run, bytes, 0 from utils_workflow.progress
), totals as (
  select namespace, run, sum(bytes) as bytes, sum(instruction) as instructions
  from history
  group by namespace, run
)
select count(*) as runs, count(t.run) as with_history,
       count(*) filter (
         where r.history_bytes <> coalesce(t.bytes, 0)
            or r.instruction_count <> coalesce(t.instructions, 0)
       ) as mismatches
from utils_workflow.runs r
left join totals t on t.namespace = r.namespace and t.run = r.id;
```

Expect zero mismatches. If any run differs, pause writers and inspect the revision, accounting triggers
and recent manual changes before resuming. Repeating `migrate` on revision 10 skips the backfill.

## Prune expired families within a strict budget

Retention is now an explicit store operation:

```ts
const result = await store.prune({ limit: 500 });
console.log(result.deleted, result.runs, result.families, result.more);
```

`limit` is 1 through 1000 and bounds the total deleted rows across every dependent table and run row in that call. It is
not a count of roots with unlimited cascading deletion. `more` is a current hint that eligible work remains. Choose the
maintenance frequency and total work budget in the application; `serve()` never starts a pruning loop.

A family is eligible only after every remaining member is terminal and has passed the longest of that member's
`dedupeMs`, `resultsMs`, and `auditMs` preservation periods, measured from completion. A live child, blocked cleanup,
unfinished successor, or active continuation segment protects the entire family. Pruning locks the family root, deletes
dependent data in foreign-key order, and retains the root until its descendants are gone. A large expired family can
therefore be removed over many small, resumable transactions.

Host-registration generations are retained separately. Pruning them without a monotonic fencing design could revive old
generation numbers, so this operation does not collect host records. Choose stable host identities for replacement and
budget separately for deployments that continually introduce new identities.

Think of retention as protecting a related family until its last obligation ends. In this example a live child keeps
the completed root and successor available too:

```mermaid
flowchart TD
    Root["Completed root"] --> Child["Live child: protects the family"]
    Root --> Successor["Completed successor"]
    Child --> Protected["Do not prune this family yet"]
    Expired["All members terminal and retention elapsed"] --> Dependents["Delete dependent rows within total row budget"]
    Dependents --> Descendants["Remove descendants before root"]
    Descendants --> Remaining{"More rows remain?"}
    Remaining -->|Yes| Next["Continue in another bounded call"]
    Remaining -->|No| Remove["Remove root last"]
```

The upper branch explains why a family is retained; the lower branch starts only after it becomes eligible. Each
deletion call shares one total-row limit across dependent records and runs. The diagram omits individual SQL tables;
their foreign-key order is the store's responsibility. An application row is never implied to be disposable merely
because the workflow records have expired.

Pruning does not delete application business tables. Application foreign keys can intentionally refuse deletion. After
an expired command and its family have been completely removed, the same submission key may create new work. Use
application-owned permanent business identity when a business consequence must remain deduplicated beyond workflow
retention. Old segments remain stored while their chain is live; continuation bounds replay work per segment, while the
finite continuation budget bounds the total number of segments.

## Test a worker handoff

A successful import should produce the same rows and one visible result even if its worker stops just after
committing a batch. Exercise that failure on a disposable database with the versions and policies you plan to run.
Use an isolated recipient for external writes. Do not send test requests to a live customer.

1. Submit a request with a stable command key while workers are offline. Submit it again. Both responses must
   identify the same run. Start the old worker and stop its process after the first committed business write.
2. Start the proposed replacement. A worker with a different policy must leave the import alone. Restore the
   original policy and confirm that the worker can resume. Compare the rows, receipts and returned result.
   If you cannot tell whether a remote write committed, check with the recipient before allowing another attempt.
3. Repeat at a saved timer and event wait. Deliver the event before and after replacing the worker. Check its
   key, the original deadline and the final result. Cancel a separate run during cleanup and inspect the receipts
   after the replacement finishes.
4. [Check retained fixtures](../../packages/workflow/README.md#record-a-bounded-fixture-and-check-a-code-change).
   When a path is opaque, run it against the saved database state. Keep the old worker available until you
   can account for every pending run.
5. Run `mise run bench:fairness` against a disposable database. Compare single-claim median and p99 with the
   5 ms and 25 ms targets. Check that competing workers finish every job once, weighted tenants receive their
   shares and a small tenant can start work during a backlog. Record the database version and queue size.

The [worker recovery tests](../../tests/workflows/recovery.test.ts) check committed writes and stale workers.
The [container tests](../../tests/workflows/containers.test.ts) exercise the HTTP service and worker separately.
Neither suite establishes your external provider's idempotency or your deployment's capacity.

## Reproduce the checks locally

Use the repository tool versions from `mise.toml`, install the locked workspace dependencies, and run type checking:

```sh
mise install
mise exec -- pnpm install --frozen-lockfile
mise run check:types
```

The canonical runner requires an explicit disposable database and runs the PostgreSQL family sequentially. It includes
workflow recovery, queue/state adapters, inspection, process/thread consumers and the PostgreSQL-backed HTTP replay test:

```sh
# Create this disposable database first; the runner does not create a database service.
export UTILS_TEST_DATABASE_URL=postgres://localhost/utils_test
mise run test:postgres
# Or select the real HTTP host-death/replay workflow alone:
mise run test:postgres -- tests/workflows/streaming/mod.test.ts
```

Several test modules can also provision their own PostgreSQL container when invoked directly without a suite URL.
Use the canonical runner for a visible, shared database selection. Operations tests recreate the tested adapter
schema and test incompatible revisions; never borrow application data. Application-table fixtures use owned schemas
where supported, and tested production adapter schemas remain shared within the disposable database.

For direct suite invocation without containers, the following variables select separate disposable databases. These
are not overrides for `mise run test:postgres`: that runner requires `UTILS_TEST_DATABASE_URL`, copies its value into
all suite variables below, and runs the selected suites sequentially. Prefer the runner above unless you need to
isolate a directly invoked suite.

| Suite                             | Database variable                        | Isolation requirement                                                                               |
| --------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Operations/maintenance            | `UTILS_WORKFLOW_OPERATIONS_DATABASE_URL` | Recreates `utils_workflow` and tests incompatible revisions; must have its own disposable database. |
| Inspection                        | `UTILS_INSPECTION_TEST_DATABASE_URL`     | Dedicated disposable inspection database.                                                           |
| Continuation, execution, pressure | `UTILS_WORKFLOW_TEST_DATABASE_URL`       | Dedicated test database; run suites sequentially.                                                   |
| Native consumers                  | `UTILS_WORKFLOW_TEST_DATABASE_URL`       | Owns a temporary application schema; tested adapter schemas still share the disposable database.                 |

Create these databases before running the tests; the suites do not create databases themselves. Do not point any of
these fixtures at an application database. The default container path isolates databases automatically.

The pressure suite defaults to 128 accepted runs and one activation slot. It verifies that all waits park, kills the
worker, delivers events while it is offline, and checks every result from a fresh worker process. To increase this
bounded local load, set `UTILS_WORKFLOW_PRESSURE_RUNS` between 33 and 2000. A passing local test establishes that
specific failure behavior; it is not a throughput SLO, regional disaster-recovery result, or production soak test.

Read the [capability comparison and remaining work](./comparison/README.md) before describing this engine as equivalent
to Temporal, Inngest, or Effect Workflow. The current candidate strengthens the embedded PostgreSQL execution model.
Managed scheduling, tenant fairness, version rollouts, container provisioning, and fleet operations remain separate
engineering work with their own acceptance criteria.


## Recover after a PostgreSQL primary fails

Run the [physical failover drill](../maintenance/07-recovery.md#recover-saved-work-after-the-database-writer-disappears)
to see a saved cursor, queue claim and workflow receipt survive an acknowledged synchronous commit and primary loss.
It owns both database containers and promotes a real physical standby. Its multi-host pool selects a writable server;
reconstructed consumers reject the stale claimant and complete accepted work without duplicating the saved note.

The operator must keep the old primary fenced, select the new writer, inspect committed identities and receipts, and
restore the chosen replication policy. A driver reconnect is not an election or a fence. The checkout pins Postgres.js
4.0.0: the drill now rejects interrupted work and recovers through the same pool in the same process. A late callback
from the lost transaction cannot write or end its replacement transaction. Upgrade caller-owned pools too, following
the linked migration instructions. A connection loss around COMMIT still requires reconciliation because the caller
may not know whether that write committed. Never replay a remote effect solely because its local transaction failed.

The [continuous-write and lost-COMMIT-reply drills](../maintenance/07-recovery.md#keep-writes-running-while-the-primary-is-unavailable)
keep guarded writes active during promotion and verify that a rejected write can already have a committed receipt.
Use `target_session_attrs: 'primary'` for the tested Postgres.js 4.0.0 topology; its `read-write` selection can admit
an unpromoted standby. Reconcile the original receipt identity under a current claim before repeating a SQL write.
The finite load cases do not establish a production capacity or multi-hour availability target.

The [lease and soak drills](../maintenance/07-recovery.md#keep-permission-alive-during-a-long-database-run) separate recovery within a live lease
from replacement after expiry. Renew the host before its claims, and never revive expired permission by retrying a
write. The opt-in two-hour test checks exact receipts while renewal and bounded recovery scans continue through one
physical promotion. It exercises an explicit store-level renewal loop; `workflow.serve()` cancels an attempt when
automatic renewal fails. Read the guide before applying the test's retry policy to a service.

## Resume a suspended generator on the same worker

The PostgreSQL worker suspends at a yield automatically. With four activation slots,
up to four parked generators can hold inputs, local variables and the current batch.
For large locals or long approvals, pass `resume: 'replay'` to `workflow.serve` to release
all parked state between turns. Either mode uses the same durable history.

A worker keeps the root generator only after the store commits its wait. It releases the activation slot.
On the next claim it reads the saved steps and checks the worker registration, consecutive claim generation,
repair epoch, policy, input, placement, implementation and saved instruction identities. It can then deliver
the saved answer directly to the suspended yield. A root map or parallel group rebuilds only its active branches and fills open slots. It keeps completed
answers in input order. Nested branches still replay from the snapshot. If a parallel branch is a generator object,
the worker reconstructs the parent on the next claim. That object has already advanced
and cannot restart at its first yield. Older completed rounds no
longer run their generator code or result codecs. The snapshot still reads the full history.

Eviction, a worker handoff, repair or restart uses ordinary replay. The oldest parked entry leaves first.
Draining releases the retained contexts. Discarding an iterator does not invoke its `finally` block.
Keep file handles, application writes, live clocks and randomness out of the generator. Put external work in
activities and use durable cleanup for obligations that must survive process loss. A cached iterator has
no permission to publish. The store must check the new claim at commit even on a cache hit.

Stores must advertise `workflow.resume` only if they provide `readSteps` and `publish`,
keep completed answers immutable within an epoch and increment the claim generation on every advance.
Other stores without the snapshot hooks continue to rebuild.

## Keep a small operation on the worker

[Define a local step](../../packages/workflow/README.md#save-a-short-read-without-queueing-a-job)
when the work is short and safe to repeat. Add `workflow.steps` to the workflow's required
capabilities. The worker checks history before calling the operation. It runs the callback
outside the database transaction, then saves the validated answer under the current claim.
A stale claim cannot publish. A crash in that gap can repeat the callback. After commit,
a replacement generator sees the saved result even if the original process never resumed.
Use a queue when another host needs to own the work or when waiting should free the slot.

For a batch of independent reads, return `workflow.step` directly from the map callback.
With `concurrency: 2`, a slow first page can overlap the second and third pages. Each slot
covers the read and its commit. Results occupy their input positions. The limit applies
to one activation, so two active jobs can run four reads. A local fault stops admission
and the worker joins already started siblings. See the [bounded example](../../packages/workflow/README.md#fetch-two-pages-at-a-time).
