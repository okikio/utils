# Recover work after a worker stops

The import screen is still waiting. A worker saved the first batch of rows and then crashed before reporting a
result. Its replacement has to answer two questions: may it run this job now, and which writes have already happened?
PostgreSQL holds both answers. Permission says who may try; a saved receipt says what committed.

The [admission walkthrough](./01-basics.md#let-the-request-finish-before-the-work-finishes) explains how the service
first saved the import request.

Three objects play different roles during recovery. The **job** is the accepted request that remains in storage. An
**attempt** is one worker's try at that job. The worker has temporary permission and renews it while it remains
responsible. If the permission expires, a new attempt may run. The old worker cannot publish a new result, but an
external effect it already performed still needs a receipt or reconciliation.

## Follow one interrupted import

Suppose Parse saves its first 1,000 rows and then its container dies. The source has 1,005 rows, so the import is
unfinished. The worker did not report a completed Parse result.

Read these two timelines together. The replacement needs a new attempt, but it can still recognize the old write:

```text
Business write                 Attempt permission
--------------                 ------------------
1,000 rows + receipt commit    First worker holds permission
Receipt stays in PostgreSQL    Worker stops; permission expires
Same receipt is read again     Replacement takes a new attempt
```

The replacement runs the same logical job. It sees the receipt, skips the first batch write, and saves the remaining
five rows. It then accepts the separate resolution job, which uses the customer's correction when it creates the
accounts. The timeline leaves out that follow-up job; the point is that replacing permission does not replace the
business write or its receipt.

The [container test](../../tests/workflows/containers.test.ts) kills the actual worker at that first committed boundary.
It adds a correction while the worker is absent. It then checks the rows, correction, duplicate command reference, and
Parse attempt count.

## Understand temporary permission

A **claim** is the database's temporary permission for one worker to run one attempt. The worker renews it while work
runs. A **lease** is the time interval for which that permission remains valid without renewal. A **generation** is a
number that changes when the database replaces that permission. A **fence** is the check that rejects a result or write
from an older generation. These names describe internal protection against old workers. They are not extra jobs you
configure.

This protection matters even if the first worker appears dead. For example, its database connection can fail while its
HTTP request keeps running. Another worker can start a replacement attempt after the lease expires. If the first worker
returns later, its old permission must not overwrite the replacement's result. Stopping renewals alone would not prevent
that late write.

A lease can expire while the old worker still holds a database lock. For example, if you suspend the worker with
`SIGSTOP`, its transaction can stay open until PostgreSQL ends it. The adapter gives a transaction up to ten seconds
and waits up to two seconds for a lock. A replacement worker can therefore time out during registration even though
the old worker's lease has expired.

The stale-worker test waits until PostgreSQL releases the lock on accepting work in that namespace. Then it starts a
replacement. Finally, it resumes the old process and checks that the store rejects the old worker's write. Releasing
the lock does not show that the old process closed every connection or ran its cleanup.

For a guarded write, pass the exact `ctx.claim` that the adapter gave the attempt. The adapter checks that it issued
that object and that the database still grants permission. Copying the fields does not grant permission. Do not save
the object for later or pass it as workflow input.

The claim answers whether this worker may write for this attempt. Your application still checks whether the caller
may make the business change and whether the change uses the current revision of the application's data.

## Put the application write and receipt in one transaction

`store.transaction(ctx.claim, options, callback)` checks whether the attempt can write before running your callback.
Even if a receipt already exists, the adapter still runs the callback after that check. Call `receipt.get()` first.
If you find a receipt, return it without repeating the write. Otherwise, make the change and return
`receipt.save(result)` in the same transaction.

The write key, validated input, and result contract identify the saved write. `contract` defaults to the write key. Use
a new versioned key or contract when the stored result contract changes. A result validator must accept its own stored
output. Avoid a transform that changes the value each time it parses.

The adapter validates the saved result and commits it with the business mutation. A callback cannot return a receipt
from another callback or use receipt methods after its lifetime ends. A plain object with a `value` field is not a
receipt. These restrictions keep a successful return tied to the actual transaction.

`getReceipt(ctx.claim, options)` checks for a committed result before expensive source or remote reads. A missing
receipt does not reserve a write. The later transaction checks permission and the receipt again.

## Keep the lock order

The guarded transaction locks these records in order:

1. The worker registration.
2. The run.
3. The job.
4. The application's business rows.

Cancellation and replacement follow the same ownership checks. This order prevents a replacement or cancellation from
taking ownership halfway through a permitted write. Keep remote calls and CSV parsing outside the transaction. The
adapter sets statement, lock, and transaction timeouts to bound these locks. The current limits are 5 seconds per
statement, 2 seconds per lock wait, and 10 seconds per transaction or idle transaction.

A transaction that acquired valid permission first may commit after its lease time passes while it holds these locks.
Cancellation or replacement waits for that transaction. A later transaction with expired permission cannot start
application writes. Thus expiry prevents a new stale write. It does not roll back a write that already won the lock
order.

The clock alone does not decide whether a write may finish. The decisive boundary is the permission check while the
transaction owns the required locks:

| Case | Timeline | Business SQL and competing control |
| --- | --- | --- |
| Permission valid when locks are acquired | Transaction locks registration, run and job; lease time then passes; transaction finishes | Its business write and receipt may commit. Cancellation or replacement waits for those locks, subject to its timeout. |
| Permission already expired when a new transaction checks | Old worker requests another guarded transaction after expiry | Permission check rejects before the callback can issue business SQL. A replacement may acquire current permission. |

For the first case, imagine a database write already in progress when an operator presses Cancel. The adapter lets
that permitted transaction reach commit or rollback before control changes ownership. It does not claim that Cancel
can undo a committed write. For the second case, holding an old claim object cannot authorize a new write merely
because the worker still runs.

Application-owned `postgres.begin()` transactions need their own database timeouts. For writes to existing guarded
records, preserve permission-before-business lock ordering. The adapter serializes guarded writes within one run in this
first profile. This is a correctness choice, not a throughput claim.

## Handle an HTTP result that was lost

A local SQL receipt cannot make a remote receiver's write atomic. The research scenario sends a stable capture key based
on scope and research ID. The receiver stores that key with its capture. A duplicate returns the saved capture and
version. The key remains the same across worker attempts and operator repair.

The container test kills the capture worker after the receiver commits but before the activity saves its result. The
replacement sends the same capture key. The receiver returns one capture, and publication creates one committed
contribution. Later deletion removes raw bytes but keeps the receiver's receipt metadata. A duplicate capture request
therefore cannot recreate expired bytes.

A different provider needs an equivalent duplicate-request contract or an inspection API. If its outcome is uncertain
and repeating it is unsafe, choose `recovery: 'reconcile'`. The run blocks after interruption. An operator must inspect
the provider before requesting another try.

## Read the visible states

| Run state   | Meaning                                                              | Operator or user action                                   |
| ----------- | -------------------------------------------------------------------- | --------------------------------------------------------- |
| `ready`     | A workflow can advance                                               | Wait for a compatible worker                              |
| `advancing` | A worker is deciding its next step                                   | Inspect if its permission repeatedly expires              |
| `waiting`   | A job, child, or timer has not finished                              | Check queued work, worker roles, and due time             |
| `settling`  | The intended exit is saved; its finalizer is unfinished              | Keep exit workers available                               |
| `blocked`   | Automatic progress stopped because repeating or continuing is unsafe | Inspect `reason`, resolve the cause, then consider repair |
| `completed` | Successful result and required finalization finished                 | Read the validated value                                  |
| `failed`    | A terminal failure and required finalization finished                | Fix the business cause before accepting a new command     |
| `cancelled` | Cancellation and required finalization finished                      | Reconcile effects already committed if necessary          |

A failed attempt is not necessarily a failed run. A transient failure can consume one attempt and schedule the next. A
missing worker can leave a valid job waiting without producing an activity failure. Use queue age and registration
monitoring to distinguish those cases.

A finalizer is a saved activity, not a JavaScript `finally` block. Its intended exit cannot change after it is proposed.
A finalizer crash repeats only finalization using its receipt. It does not restart source parsing or change a successful
domain result into a different result.

## Decide what an operator may retry

`client.get()` exposes the state, reason, and current recovery `epoch`. A repair must supply that current epoch, an
actor, a reason, and a bounded extra attempt count. The adapter records an audit entry and invalidates old worker
permission. It keeps all logical job and external-write identities.

Request repair after you restore the exact code version the job needs or check what a provider did when its reply
was lost. Repair leaves the accepted input, policy, and code version unchanged.

If the run blocks with `history_limit`, PostgreSQL still holds the job records and receipts. Repair cannot raise
the saved limit: it rejects with `repair_policy`. Check what the original run did before submitting a new command
with a new key and policy.

A worker needs both the definition and the policy saved when the client submitted the run. For example, increasing a
queue limit changes the policy fingerprint even if its name and version stay the same. With the PostgreSQL adapter,
a worker that accepts only the new policy leaves the old work queued. Start a worker with the original policy and
definitions. Ready work can then resume without repair. For an activity, inspect the job with `inspector.explain()`.
A failed `lane` check means no live worker advertises both the required definition and an eligible policy.

A code version identifies the workflow program and its expected saved step sequence. Keep the old version available
during a rolling deployment. A new worker leaves old-version work for a live compatible worker. If no compatible worker
exists when missing workflow code is detected, the run blocks with `missing_version`. Restore that version and request
audited repair. Never change a deterministic program under its existing version.

## Keep cancellation separate from undo

Aborting `client.wait()` only stops that caller's observation. `client.cancel()` changes the saved run and asks active
work to stop. Draining a worker stops new attempts in that process and waits for active work. Killing a container ends
that process without running its cleanup. These actions have different purposes.

None of these actions undoes committed SQL. An HTTP receiver may also have accepted a write while the request was
in flight. To withdraw permission for the business action, first take the application's lock for the affected record.
Update the application's grant or the revision of the mapping it checks. Then request cancellation. If that request
is interrupted, send it again. Independent children and independent follow-up jobs that the service already accepted
still need to finish their work.

The [test map](./07-tests.md) identifies the cases for each crash window, stale worker, cancellation race, and repair.
