# Wait for an event

An import may need a person to approve it after validation. The workflow records what it is waiting for and continues
when it receives the matching approval. With saved execution, no worker has to stay running just to listen for it.

`signal()` declares an event's name and the data it accepts. For example, `Approved` accepts a boolean: `true` or
`false`. The workflow asks for that event with `wait(Approved, { key })`; the key identifies which approval it needs.
An authorized sender uses `client.send()` to save a delivery for that run. Declaring the event alone sends nothing.

For an ordinary event inside one running process, use Observables directly. No workflow is needed:

```ts runnable
import { createEventDispatcher, waitForEvent } from '@okikio/observables';

const events = createEventDispatcher<{ approved: boolean }>();
try {
  const waiting = waitForEvent<{ approved: boolean }, 'approved'>(
    events,
    'approved',
  );
  events.emit('approved', true);
  console.log(await waiting);
} finally {
  events.close();
}
```

```text output
true
```

The listener must exist before delivery. Its subscription ends when the event arrives, the bus closes, or the supplied
`signal` aborts. This wait and any replay buffer are process-local.

Use the workflow adapter when local work also needs run/key matching and retained early delivery. The adapter uses
Observables' dispatcher and `waitForEvent()` for live notifications. It adds a bounded inbox, schema checks, duplicate
checks, and workflow deadlines. PostgreSQL provides the separate saved inbox for restart recovery.

The import has three possible answers: approved, rejected, or expired. In the complete local flow below:

1. `Approved` declares the boolean message; `Import` declares input and result shapes.
2. The inbox saves `true` at run `import:42`, event `import.approved`, key `review` before execution starts.
3. `workflow.run` steps through the generator. `yield* workflow.wait(...)` asks the scheduler for that address.
4. The inbox supplies its retained value, the generator returns `approved`, and the ordinary outer `await` receives it.

`yield*` pauses a generator at an instruction. It is how the scheduler sees the wait; it does not keep an async function
alive in a durable worker. Context owns local cleanup, the inbox owns addressed messages, and the scheduler connects
the program to that inbox. These memory owners disappear with the process.

After `mise run prepare`, save this block as `approval.ts` and run
`mise exec -- deno run approval.ts`. No database or service is required. Look for `approved`: it shows that the
event was retained even though the workflow had not started waiting when it arrived.

```ts runnable
import * as schema from '@okikio/schema';
import * as context from '@okikio/context';
import * as workflow from '@okikio/workflow';

const Approved = workflow.signal({
  id: 'import.approved',
  value: schema.boolean(),
});
const Import = workflow.define({
  id: 'import.review',
  version: '1',
  input: schema.object({ until: schema.string() }),
  result: schema.oneOf(['approved', 'rejected', 'expired']),
});
const Review = workflow.handler(Import, function* (ctx) {
  const approval = yield* workflow.wait(Approved, {
    key: 'review',
    until: ctx.input.until,
  });
  if (approval.type === 'timeout') return 'expired';
  return approval.value ? 'approved' : 'rejected';
});

await using owner = context.create({ id: 'example' });
using inbox = workflow.events({ capacity: 10 });
await using scheduler = workflow.scheduler({ events: inbox });
await using ctx = await workflow.context({
  definition: Import,
  input: { until: '2099-01-01T00:00:00Z' },
  runId: 'import:42',
  ctx: owner,
});
// Delivery can happen before the workflow reaches the wait.
await inbox.send(ctx.runId, Approved, true, { key: 'review' });
console.log(await workflow.run({ ctx, implementation: Review, scheduler }));
```

```text output
approved
```

Try changing the value passed to `inbox.send()` from `true` to `false`, keeping the address the same. The program
prints `rejected`. The message still arrived; it carried the opposite decision.

The delivery address contains the run, event name, and logical key. Use a different key for each separate approval or
callback. Two instruction positions cannot consume the same address. This is one delivery per logical wait, not a
broadcast channel or an unbounded event stream.

The value is checked against the event schema. The event result has two forms: `{ type: 'received', value }` and
`{ type: 'timeout' }`. A received `undefined` value remains distinguishable from a timeout. Use schemas that accept
their saved representation through an explicit codec when it differs from the application value.

## Use a saved wait

An early approval is useful only if it reaches the right pending decision. The address is the combination of run,
event name and logical key; sharing just the event name would mix different imports:

```mermaid
sequenceDiagram
    participant S as Sender
    participant I as Inbox
    participant W as Workflow
    S->>I: Save true at address
    Note over I: Before execution
    W->>I: Wait at same address
    alt Value available
        I-->>W: received true
    else Deadline wins
        I-->>W: timeout
    end
```

The address is the complete run/name/key tuple: `import:42`, `import.approved`, `review`.
This illustrates one wait, not a broadcast to every listener. The local example's inbox is lost with its process.
The saved adapter below retains addressed delivery in PostgreSQL so a replacement can rebuild the wait; ordinary
live notifications only prompt another check. The event schema still decides whether the delivered value is valid.

The [worker fixture](../../tests/workflows/scenarios/events.ts) lists the definitions, policy, resources, engine,
capacity, and worker setup. It is executable source used by the recovery suite. In an application service, use the same
definition and policy with a PostgreSQL store:

```ts
import postgresjs from 'postgres';
import * as postgres from '@okikio/storage/workflow/postgres';
import * as workflow from '@okikio/workflow';
// Application declarations. See the complete fixture linked above for its policy.
import { Approved, Import, Policy } from './definitions.ts';

const sql = postgresjs(databaseUrl);
try {
  await using store = postgres.open({ database: sql, namespace: 'imports' });
  const client = workflow.client({ store, policy: Policy });
  const ref = await client.submit(Import, { until: approvalDeadline }, {
    scope: accountId,
    key: requestId,
  });
  // A later authorized request or callback uses the saved reference.
  await client.send(ref, Approved, true, { key: 'review' });
} finally {
  await sql.end();
}
```

The application owns authorization, the saved reference, callback authentication, and the deadline. Possessing a
reference is not an authorization check. The service must check the account before accepting or sending work.
`client.send()` currently commits its own store transaction. It is not part of the `client.in(tx)` view.

Run `postgres.migrate({ database: sql })` as an explicit deployment step before starting this version's workers. It adds
the event inbox, report storage, and instruction fields. Store readiness checks for these additions. The workflow policy
can require `workflow.events`. This describes adapter support; it does not prove that an external callback service is
online.

The worker saves the wait and releases its workflow slot. No activity slot or live subscription is held while the run
waits. An event accepted before the wait is retained. An event accepted after the wait saves its result and makes the
run eligible to continue. The sender needs no live worker. A replacement reads the saved result and continues the
workflow.

Use an absolute `until` value from saved input or an earlier recorded instruction. Do not calculate a new deadline from
the wall clock each time the generator runs. Replay checks the event name, key, and deadline. Changing them for a saved
instruction causes a replay conflict. Omit `until` only when an indefinite wait is intentional.

PostgreSQL serializes delivery and timeout changes for the same run. Its clock determines receipt and expiry. An early
event counts only if it was saved by the deadline. A new delivery after a saved wait expires is rejected. The worker's
recovery scan records timeout and resumes the workflow. If every worker is down, the deadline still expires, but the
workflow continues only after a worker returns.

Send the same value to the same address again and the inbox accepts it without delivering it twice. Send a
different value to that address and the call reports a conflict. A terminal or blocked run rejects a new event,
but still accepts a repeat of an event it already accepted. Cancellation stops the run without undoing saved
events or business writes.

## Limits and recovery

Saved events and instruction results count against `historyBytes`. Early events are bounded too. Oversized delivery
rejects before it commits. Keep callback values small. Store a stable object reference when the callback refers to large
data. The retention policy describes preservation obligations; it does not install an automatic deletion service.

The local inbox has different storage ownership. Its capacity counts all retained addresses, including completed and
timed-out waits. Closing it releases local waiters and clears memory. Process loss clears the inbox. Supply the same
clock to the inbox and scheduler when using a test clock.

The deprecated `wait(signal, input)` signature remains available for custom local command handlers. The PostgreSQL
service does not implement that general custom command. Use `wait(Approved, { key })` for the saved delivery contract
described here.

The [event recovery suite](../../tests/workflows/events.test.ts) kills worker processes. It checks early delivery,
delivery while the worker is down, timeout after replacement, changed duplicates, namespace checks, cancellation, and
storage limits. It uses PostgreSQL in Testcontainers. The existing
[container suite](../../tests/workflows/containers.test.ts) covers service and worker containers for the larger import and
research scenarios.

## Start several runs from one saved event

When a crawler saves a page, the search index and the audit log may each need their own run. A crash between two
separate submissions could leave the page visible in search with no audit job. Use `store.fanout` inside a saved
PostgreSQL activity when every subscriber must get a job in the same commit.

The application chooses the subscribers. Keep the routing version and the inputs in the producer's saved data or in
an immutable application record. The example below assumes that `Index` and `Audit` are registered definitions that
accept a page ID. The [policy](./03-policy.md#read-the-policy) for the producing run must list both as successor
choices, allow at least two successors and reserve capacity for the family.

```ts
const deliveries = await store.fanout(ctx.claim, {
  key: page.id,
  version: 'page-saved-v1',
  targets: [
    { name: 'search', definition: Index, input: { page: page.id } },
    { name: 'audit', definition: Audit, input: { page: page.id } },
  ],
});
```

The returned entries are in subscriber name order. Each has a `name` and a run reference `ref`. Inspect each run
through its definition with `client.get`. The two jobs can finish or fail independently. An external index still
needs a repeat-safe write key because an admitted job may run more than once.

- If the worker loses the response, repeat the call on the same job with a current claim. Changing the order is safe.
  PostgreSQL returns the original run IDs. A new producer job has a separate key space.
- If routing has changed, restore the original version, names, definitions and inputs. The receipt stores their
  fingerprint and the accepted references. A changed plan raises `receipt_conflict`. Keep old routing rules available
  until those jobs have finished retrying.
- If a subscriber is refused, the entire transaction rolls back, including earlier admissions. Check the saved
  successor policy and the input and result byte limits before retrying. The event must fit as a group.

Use one to sixteen distinct subscriber names. Keys, names and versions must contain visible text and fit in 128
characters. Reserve the `fanout:` receipt prefix within this job. The store opens its own transaction, so a separate
write that saved the page needs its own recovery plan. The
[PostgreSQL operations tests](../../tests/workflows/operations.test.ts) exercise worker replacement and a refusal
after the first subscriber was admitted.
