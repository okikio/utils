# `@okikio/workflow`

A photo upload saves a title and adds the photo to an album. If a caller repeats the same upload after losing the
reply, it wants the original photo ID. Calling the two functions again can create a second title and album entry.
A workflow names those steps so the runner can record their results and reuse them for the same run.

## Install

Use native JSR imports in Deno or use the JSR CLI in an npm-compatible project. If you install from npm directly,
configure the [JSR compatibility registry](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for packages that depend on other JSR libraries.

```sh
deno add jsr:@okikio/workflow    # Deno
npx jsr add @okikio/workflow     # JSR in an npm-compatible project
npm install @okikio/workflow     # npm registry
```

Import the package as `@okikio/workflow` after installing it. Select an adapter that your runtime provides when an
example uses host-specific APIs. [Run an example in your own project](https://github.com/okikio/utils/blob/main/docs/05-runtime.md#run-a-portable-example-in-your-own-project).

This package separates the sequence from the code that performs each job. An [activity](https://github.com/okikio/utils/blob/main/packages/activity/README.md) describes
one job; the workflow requests those jobs in order. A scheduler consults recorded results and sends new work to an
executor. An executor is the host that runs the supplied job implementation.

The tutorial below keeps the photo and its recorded results in memory. Run it first if you want to see what replay
does without setting up a server. If accepted work must survive a process restart, follow the
[durable workflow guide](https://github.com/okikio/utils/blob/main/docs/workflows/01-basics.md). That path uses `client` and `serve` with the
[PostgreSQL adapter](https://github.com/okikio/utils/blob/main/packages/storage/workflow/postgres/README.md) and supplies its own business storage and write receipts.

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

When starting `workflow.serve`, pass just the handlers this worker runs.
Omit `workflows` for activities alone. Omit `resources` when no local handler
needs a client. A missing declared resource stops startup. By default the
worker has one slot each for activities, workflow steps, finalizers and control.
Set `capacity` to change the limits.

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

`tx` lets your save function write the receipt on the same connection that
`submit` uses to queue the job. The store opens and closes the transaction.
`submit` inherits the scope and key.

Imagine the worker is offline. The upload still succeeds. Once PostgreSQL commits,
the inbox can show the receipt as queued. The callback returned a receipt ID and
a job reference. Only the worker can supply the extracted total, possibly much later.

| What the caller needs | What to do after the commit |
| --- | --- |
| Acknowledge the upload | Return `result`. The worker can pick up the job after the request ends. |
| Display progress | Subscribe to `jobs.watch(result.job, { signal })`. A worker that reports no progress can finish without a single update. |
| Use the extracted data | Call `await jobs.wait(ReadReceipt, result.job, { signal })`. It returns the saved output or rejects if the job failed, was cancelled or is blocked. |

Choose either observation independently. A later request can use the saved job
reference even if the worker already finished. Stopping observation leaves the
job running. A worker failure after commit leaves the receipt in the inbox.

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

## Save a photo and reuse its completed steps

Save a photo title, then add its returned ID to an album. Running the same logical upload again should return that ID
without adding a second title or album entry. The two arrays at the end let you inspect whether either write repeated.

Save this first program as `ordinary-upload.ts` and run `mise exec -- deno run ordinary-upload.ts`. It uses only
ordinary JavaScript and needs no package setup. Before recording anything, consider those calls. Each call to `save`
appends a title. Repeating the function therefore appends twice, even though its input is unchanged:

```ts runnable=ordinary-upload.ts
const titles: string[] = [];
const album: string[] = [];
/** Simulate a write without deduplication, so repeated calls expose the problem replay must address. */
async function save(title: string): Promise<string> {
  titles.push(title.toUpperCase());
  return `asset-${titles.length}`;
}
/** This ordinary function repeats both writes on every call, even when the title is unchanged. */
async function upload(title: string): Promise<string> {
  const id = await save(title);
  album.push(id);
  return id;
}
console.log(await upload('summer trip'), await upload('summer trip'));
console.log(titles.length, album.length);
```

```text output
asset-1 asset-2
2 2
```

The next example exposes the local pieces so you can see who runs work and who remembers answers. You do not need
to reproduce this wiring for every application. For one checked call use `activity.runLocal()`. For pause and cancellation
in one process use Task. For accepted work that must survive process loss, use the
[complete stored workflow](https://github.com/okikio/utils/blob/main/docs/workflows/01-basics.md), which selects a persistent store and owns the worker loop.
The memory history below demonstrates replay in one process; it cannot recover after that process exits.

## Record the same two writes

Keep those two writes, but ask the scheduler for each result instead of calling it directly. In a workflow generator,
`yield* ctx.trigger(SaveTitle, input)` means “request this named job, then continue with its result.” JavaScript pauses
this generator at the instruction. The scheduler either supplies a compatible recorded answer or runs the job. `await`
still belongs inside the ordinary activity implementation that actually writes the data.

These objects divide responsibility for running and remembering the two photo writes:

| Owner                                | Role in this upload                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| Activity definition / implementation | Describe checked save/album calls / supply their ordinary async functions.              |
| Resource collection                  | Acquire the photo store and own its cleanup; activities borrow it.                      |
| Engine and local provider            | Select and execute implementations in this process. Declaring an engine starts nothing. |
| Dispatch and executor                | Retain pending jobs / take those jobs and run the provider.                             |
| History and scheduler                | Retain completed instructions / decide whether a request reuses or runs work.           |
| Context                              | Supply cancellation and local cleanup lifetime. It does not persist an execution.       |

From the repository root, run `mise run prepare` once. Save the next block as `recorded-upload.ts` and
run `mise exec -- deno run recorded-upload.ts`. These workspace imports need no published package or network service.

```ts runnable=recorded-upload.ts
import * as activity from '@okikio/activity';
import * as engine from '@okikio/activity/engine';
import * as local from '@okikio/activity/local';
import * as context from '@okikio/context';
import * as resource from '@okikio/capability/resource';
import * as dispatch from '@okikio/workflow/dispatch';
import * as history from '@okikio/workflow/history';
import * as workflow from '@okikio/workflow';
import * as schema from '@okikio/schema';

// Schemas and engine identity describe calls; they do not start the executor.
const TextSchema = schema.string();
const Local = engine.define({ id: 'local' });

// Activities borrow this contract. The collection below owns its live
// implementation.
const Store = resource.define<{
  /** Append a title and return the new application asset ID. */
  save(title: string): Promise<string>;
  /** Append that asset ID to this example's album and return it. */
  addToAlbum(id: string): Promise<string>;
}>({
  id: 'photo.store',
  description: 'Save titles and append photo IDs to an album.',
});

// These arrays are the entire business store; a restart loses them.
const titles: string[] = [];
const album: string[] = [];
const store = resource.handler(Store, () => ({
  /** Simulate the title write so the final array reveals any repeat. */
  async save(title) {
    titles.push(title);
    return `asset-${titles.length}`;
  },
  /** Keep the album write separate so replay must remember both instructions. */
  async addToAlbum(id) {
    album.push(id);
    return id;
  },
}));

// Declare each checked business operation before supplying its implementation.
const SaveTitle = activity.define({
  id: 'photo.save-title',
  version: '1',
  input: schema.string({ minLength: 1 }),
  result: TextSchema,
  placement: engine.require(Local),
  resources: [Store],
});
const AddToAlbum = activity.define({
  id: 'photo.add-to-album',
  version: '1',
  input: TextSchema,
  result: TextSchema,
  placement: engine.require(Local),
  resources: [Store],
});

const saveTitle = activity.handler(SaveTitle, async (ctx) => {
  const photos = await ctx.get(Store);
  return await photos.save(ctx.input.toUpperCase());
});
const addToAlbum = activity.handler(AddToAlbum, async (ctx) => {
  const photos = await ctx.get(Store);
  return await photos.addToAlbum(ctx.input);
});

// The generator requests jobs. It does not perform the array writes itself.
const UploadPhoto = workflow.define({
  id: 'photo.upload',
  version: '1',
  input: TextSchema,
  result: TextSchema,
  activities: [SaveTitle, AddToAlbum],
});
const uploadPhoto = workflow.handler(UploadPhoto, function* (ctx) {
  const id = yield* ctx.trigger(SaveTitle, ctx.input);
  return yield* ctx.trigger(AddToAlbum, id);
});

// Lifetime owners close in reverse order; activities borrow the resource
// collection.
await using parent = context.create({ id: 'photo-parent' });
await using stores = await resource.open(store, { ctx: parent });

// Dispatch retains requests; history retains their recorded answers in this
// process.
await using jobs = dispatch.memory();
await using records = history.memory();
await using scheduler = workflow.scheduler({
  activityDispatch: jobs,
  history: records,
});

// This executor takes pending jobs and runs the local provider.
await using executor = await workflow.executor({
  dispatch: jobs,
  engine: Local,
  hostId: 'photo-host',
  capacity: 1,
  provider: local.create({
    engine: Local,
    implementations: [saveTitle, addToAlbum],
    resources: stores.collection,
  }),
});

// Both passes use the same run identity and history, so the second reuses
// completed instructions.
for (const pass of ['first run', 'replay']) {
  await using run = await workflow.context({
    definition: UploadPhoto,
    runId: 'photo-upload-1',
    input: 'summer trip',
    ctx: parent,
  });
  console.log(
    pass,
    await workflow.run({ ctx: run, implementation: uploadPhoto, scheduler }),
  );
}
console.log('Saved titles:', titles.join(','));
console.log('Album entries:', album.join(','));
```

Expected output:

```text output
first run asset-1
replay asset-1
Saved titles: SUMMER TRIP
Album entries: asset-1
```

The first activity checks and saves the title, returning `asset-1`. The second appends that ID to the album. The final
two lines inspect the actual arrays used by the supplied store: one saved title and one album entry after two passes.
The scheduler records returned values; the activity implementations perform the writes.

Read this diagram as one call to save the title. The album call follows the same path. History owns the reusable answer;
the executor owns the live activity call. A history hit skips the executor and therefore skips the write.

```mermaid
sequenceDiagram
  participant Program as UploadPhoto generator
  participant Scheduler
  participant History as In-memory history
  participant Executor as Local executor
  participant Store as Photo store
  Program->>Scheduler: Request SaveTitle for this run and instruction
  Scheduler->>History: Look for a compatible completion
  alt First pass
    History-->>Scheduler: No recorded answer
    Scheduler->>Executor: Admit and claim the activity
    Executor->>Store: save(title)
    Store-->>Executor: asset-1
    Executor-->>Scheduler: Completed activity result
    Scheduler->>History: Record completion
  else Replay
    History-->>Scheduler: Recorded asset-1
  end
  Scheduler-->>Program: Resume generator with asset-1
```

The loop then repeats the same run identity, input and program while the same stores remain alive. The replay returns
the recorded instruction results, so neither write runs a second time. Change the title and give it a new `runId` to
start a different logical run. Reusing a run's identity with changed instruction data is a conflict, not a request to
silently replace its recorded work.

The example uses real activity implementations through `local.create()`. It does not simulate a remote computer, save
records to disk or prove that a remote write happens exactly once. The collection supplies the same lazy store to both
activities. The arrays are deliberately not idempotent: calling their methods again appends another entry. The demo
shows replay of accepted completions, not recovery from a crash between a write and recording its result. A production
store needs stable write keys or another duplicate-write policy for that gap.

## Wall instants and local scheduling

The worker checks for recoverable jobs as soon as it starts. It uses a clock that measures elapsed time for the waits
between polls, registration renewals, and recovery scans. It also uses elapsed time to decide whether the last scan
is recent enough for readiness.

The `checkedAt` report uses Temporal to write the scan time as UTC text with millisecond precision. Adjusting the
wall clock can change that timestamp without changing an interval or grace period already underway. The store
decides when saved deadlines and leases expire. Workflow code still uses the clock its caller set on the Context.

## Execution and wake-ups

The [execution guide](https://github.com/okikio/utils/blob/main/docs/workflows/13-execution.md) explains the common
activity and workflow operations across local and durable hosts. It also covers saved parallel branches, relative
timers, race cancellation, notification ownership, and crash tests. A PostgreSQL worker listens before scanning and
keeps a bounded fallback scan. `serve({ pollIntervalMs })` sets the maximum idle interval; its default is 1000 ms.
Renewal and recovery run on their own timers, and a store with `takeBatch()` fills up to 16 free slots per transaction.
`postgres.open({ database, namespace, notifications: false })` selects polling for transaction-pooled connections. The
worker owns its notification session. The application owns its query pool and closes it after worker drain.

Draining stops new claims and joins claims already awaiting a storage reply, then waits for their admitted work and
cleanup. `worker.state().pendingClaims` distinguishes that acquisition wait from active code. A drain timeout leaves
`closed` pending; it does not release borrowed resources while an attempt can still use them. After repeated scan
failures exhaust the retry budget, the worker starts the same drain automatically. `closed`, `drain()` and asynchronous
disposal reject on a terminal scan or release failure. All release steps are attempted, and an `AggregateError` retains
multiple failures. A successful `closed` means admission, work and cleanup have joined and registration was released.

## Preserve authored types through storage and replay

Definitions retain their literal ID, version and declared activity, child, resource, failure and effect unions.
`ctx.trigger()` accepts the exact activities and children declared by its workflow. Selecting a subset of a catalog
narrows the resulting declarations as well.

Caller input, validated execution input and encoded storage data have distinct types. A codec can, for example, accept a
date string, provide a `Date` to the implementation, and save an ISO string. Admission decodes and then encodes before
storage; replay decodes the saved representation; result observation decodes through the declared result contract. A
transforming schema without an encoder rejects before a durable value is written.

Local history uses the same result codecs for individual instructions and for nested parallel, race, map and retry
results. Composite history stores explicit completion envelopes so `undefined`, a success value and a declared failure
remain distinct. Saved history from an older representation requires an explicit migration or a new workflow version.

Instrumentation is borrowed explicitly through `client({ instrument, ... })` and `serve({ instrument, ... })`. The
worker propagates that instrument to local activity and resource contexts. Omitting it keeps the portable runtime
independent of OpenTelemetry or LogTape; the optional telemetry adapter provides those integrations.

## Move from local replay to saved execution

A photo pipeline and a report pipeline can reuse recorded step completions. A local history demonstrates replay; a saved
execution needs a persistent store and a running executor.

Use a regular function until work needs recorded instructions or recovery. Activity owns individual checked calls;
Scheduler and Storage own dispatch and saved state.

Replay does not make arbitrary remote writes exactly-once. Preserve deterministic instruction order and define
transactions, receipts, or receiver idempotency where writes can repeat.

The [connected consumer guide](https://github.com/okikio/utils/blob/main/docs/workflows/14-consumers.md) shows `ctx.trigger()` for activities and children,
background acceptance through effects, event-only `wait()`, `sleep()`, standard progress, and durable `defer()` cleanup.
It links the complete service, process, thread, policy, and recovery tests.

The library's saved-work schemas use `@okikio/schema` and implement Standard Schema. Native validators provide
`parse(value)`. Explicit codecs describe a different application and saved representation without guessing how to
reverse a transformation.

## Choose an entry point

Use the table to find a focused import for the job you need. Contract links open the exact public source, including its
options and types.

| Import                       | Use it to                                                                | Exact contract                |
| ---------------------------- | ------------------------------------------------------------------------ | ----------------------------- |
| `@okikio/workflow`           | Use the package entry shown in the complete examples above.              | [Contract](./mod.ts)          |
| `@okikio/workflow/dispatch`  | Admit activity jobs, register executors, and own attempt leases.         | [Contract](./dispatch.ts)     |
| `@okikio/workflow/history`   | Record instructions and reuse their completions during replay.           | [Contract](./history.ts)      |
| `@okikio/workflow/types`     | Import public types for this capability; this entry does not start work. | [Contract](./types.ts)        |
| `@okikio/workflow/execution` | Use the saved execution contracts shared by clients and stores.          | [Contract](./execution.ts)    |
| `@okikio/workflow/testing`   | Record and archive bounded completed workflow fixtures.                  | [Contract](./testing.ts)      |
| `@okikio/workflow/replay`    | Check saved completions against the current exact workflow definition.   | [Contract](./replay/mod.ts) |
| `@okikio/workflow/actors` | Submit ordered commands to addressable state and recover committed replies. | [Durable Actors](./actors/README.md) |
| `@okikio/workflow/actors/store` | Implement durable admission and fenced settlement for actor turns. | [Contract](./actors/store.ts) |

## Record a bounded fixture and check a code change

Use `/testing` to run a trusted implementation with explicit command services and retain its completed instruction
history. Use `/replay` to check that fixture through the same production scheduler, with no command services available:

```ts runnable
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';
import * as workflow from '@okikio/workflow';
import * as testing from '@okikio/workflow/testing';
import * as replay from '@okikio/workflow/replay';
import { temporal as Temporal } from '@okikio/duration/temporal';

const Greeting = workflow.define({
  id: 'example.greeting',
  version: '1',
  input: schema.string(),
  result: schema.string(),
});
const implementation = workflow.handler(Greeting, function* (ctx) {
  yield* workflow.sleep('PT1S');
  return ctx.input;
});
await using parent = context.create({ id: 'fixture-owner' });
const limits = { maximumEntries: 1000, maximumBytes: 1_000_000 };
const recorded = await testing.run(implementation, {
  ...limits,
  ctx: parent,
  input: 'hello',
  runId: 'compatibility-fixture',
  scheduler: {
    async command() {
      return workflow.success(Temporal.Instant.from('2026-01-01T00:00:00Z'));
    },
  },
});
const archive = await testing.encode(recorded.fixture, limits);
const fixture = await testing.decode(archive, limits);
const checked = await replay.check(implementation, fixture, {
  ...limits,
  ctx: parent,
  controls: 'verify',
});
console.log(
  JSON.stringify([checked.value, checked.matched, checked.opaqueControls]),
);
```

```text output
["hello",1,[]]
```

The recorder limits the number of entries it keeps and the bytes used for stored metadata and results. Before
exporting, it also checks the size of the complete fixture, including its input and contract identity. If the input
is `undefined`, the archive records that explicitly. It does not replace it with `null` or omit it.

The limits do not cover memory that your codecs or command callbacks allocate themselves. If a recording fails or
stops while the workflow is suspended, the recorder does not export it as a complete fixture. The SHA-256 archive detects accidental corruption; it does
not authenticate a sender. Decode does not schedule work or import definitions. Supply the trusted exact definition
explicitly when checking; a different ID/version rejects before execution.

The checker rejects a missing step before dispatch, reports a changed instruction's exact path and fingerprints, and
rejects extra retained steps. Saved payloads pass through current instruction codecs. Generator and schema code still
runs and must obey the normal rule that external work goes through yielded instructions. By default, the checker
uses a saved control result as one step. `opaqueControls` lists paths where the checker did not enter the branches.
A changed timer inside a completed parallel branch can therefore go undetected.

Record a fresh fixture before checking a release. Fixture format 2 keeps each branch's instruction order
and the encoded workflow result. Reversing two named waits now fails even if they return equal values.
Concurrent branches may complete in either order. The archive envelope still uses version 1. You can decode
an older fixture for inspection, but replay cannot prove its order or final result. Record it again with the
original implementation before comparing a proposed change. Treat recorded outputs as sensitive data.

For a release check, use `controls: 'verify'` as shown above. It checks each successful `parallel()` and `map()`.
The checker runs the branch logic, reads each leaf result from the fixture and compares the reconstructed control
result with the saved one. No activity or timer is dispatched. A changed instruction raises `ReplayError`. A missing
entry or a different control result raises `ReplayCheckError` with code `missing` or `result` and the affected path.
A race, retry or unsuccessful control raises `opaque` because this check cannot establish its execution order.
Keep the old workflow version available and test those paths with a saved run and a replacement worker.
Cleanup failures retain their production error boundary.

These fixtures describe process-local instruction history. PostgreSQL's existing inspector remains the owner of
paginated lifecycle events, attempts, waits, host leases, pauses and continuation chains. Importing a diagnostic fixture
does not create a durable run, grant a claim, restore a continuation reservation or authorize external effects.

## Measure dispatch admission and completion

The focused benchmarks measure 1,000 deterministic jobs through add/claim/complete. The benchmark compares against
native Map bookkeeping without placement, validation or leases. This local component benchmark is not process-death
recovery; composed recovery stays at root.

From the repository root, run the package's tests before you collect timings:

```sh
pnpm --filter ./packages/workflow --fail-if-no-match run test
pnpm --filter ./packages/workflow --fail-if-no-match run bench
```

These commands use package-owned fixtures and development dependencies. The
[benchmark protocol](https://github.com/okikio/utils/blob/main/docs/benchmarks/01-running.md#choose-a-comparison-that-answers-the-question) explains fair
comparisons, raw report collection and the limits of local measurements.

The package separates [declarations](./mod.test.ts), [deterministic composition](./composition.test.ts) and
[cleanup](./cleanup.test.ts). Their [local runner fixture](./fixtures/program.ts) owns a fresh Context and Scheduler per
run and borrows any supplied history. Durable dispatch and native host recovery have separate integration suites; the
local fixture does not establish those capabilities.

## Wait for time or an addressed event

Use `yield* workflow.sleep({ seconds: 5 })` for a relative timer. Use `yield* workflow.sleep({ until })` for an absolute
UTC deadline. Both return a `Temporal.Instant`. Use `yield* workflow.wait(Approved, { key: 'approval', until })` for a
saved event with a deadline. It returns received data or a timeout. Keep `defer()` for cleanup. See the
[execution guide](https://github.com/okikio/utils/blob/main/docs/workflows/13-execution.md) for composition and
recovery.

## Return activity work to one pooled host

`placement.host(executor, hostReference)` selects a particular thread or child process inside a registered provider. It
survives saved-job and nested-workflow serialization, while the referenced native host remains live. Retirement or
replacement makes the old reference lost; retries cannot choose a sibling. See
[Physical hosts](https://github.com/okikio/utils/blob/main/docs/workflows/19-hosts.md) for the complete setup and
[Resource sessions](https://github.com/okikio/utils/blob/main/docs/workflows/18-sessions.md) for resource ownership.

## Read further

The [Workflow guide](https://github.com/okikio/utils/blob/main/docs/workflows/README.md) explains the model, manual
alternatives, and composition.


See [event waits](https://github.com/okikio/utils/blob/main/docs/workflows/11-events.md) for `wait(Event, { key })` and
`client.send()`. See [saved progress](https://github.com/okikio/utils/blob/main/docs/workflows/12-progress.md) for
progress effects and `client.watch()`.

For bounded host sharing and inherited required locations, read [Placement](https://github.com/okikio/utils/blob/main/docs/workflows/17-placement.md). It
connects registration, ancestor capacity, durable claims, replacement fences, and cooperative host turns.

## Avoid repeating completed work in a busy worker

The PostgreSQL worker automatically suspends a root generator at a wait. It keeps at most
one parked generator per activation slot. Use `resume: 'replay'` in `workflow.serve` for long
waits or large local variables when releasing memory matters more than repeating computation.
The worker rechecks the saved history under a new claim and can always recover from PostgreSQL
after eviction or restart. Keep the generator deterministic and put I/O in activities.

## Save a short read without queueing a job

For a small, repeatable read, use `yield* workflow.step` inside a workflow handler. The
worker runs it in its activation slot and commits the answer before the next yield.
Declare `'workflow.steps'` in the workflow policy's `requires` list and use a PostgreSQL
worker that supports it. The in-memory scheduler can also run the same operation.

```ts
import * as workflow from '@okikio/workflow';
import * as schema from '@okikio/schema';

const Title = {
  id: 'page.title',
  version: '1',
  input: schema.string(),
  result: schema.string(),
  async run(url: string) {
    // In this example the application supplies a trusted fixture URL.
    const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
    if (!response.ok) throw new Error('Page unavailable');
    return (await response.text()).match(/<title>(.*?)<\/title>/iu)?.[1] ?? '';
  },
};

function* readTitle() {
  return yield* workflow.step(Title, 'https://example.org/', { key: 'home' });
}
```

Recovery checks the path, key, definition version and input. Change the version when
changing the meaning of a result. The stored answer survives worker replacement.
If the process dies after the GET and before commit, another worker can repeat that GET.
If only the commit reply is lost, the next activation checks for the saved answer first.
An exception faults the run. Set an I/O timeout because a slow call occupies the worker.
Use an activity for independent retries, placement, quotas or external writes.

### Fetch two pages at a time

Use direct steps in `map` or `parallel` to overlap bounded reads in one activation.

```ts
function* titles(urls: string[]) {
  // Each URL must be unique in this small, trusted batch.
  return yield* workflow.map(
    urls,
    (url) => workflow.step(Title, url),
    { key: String, concurrency: 2 },
  );
}
```

A free slot takes the next URL as soon as its answer commits. The returned titles keep input
order even if the second page finishes first. Each answer has its own checkpoint. A replacement
worker reruns only unfinished reads. A fault stops new admissions and the worker joins the
other active reads before leaving the group. Give each call a timeout.

The bound is per group, per activation. Use explicit concurrency for parallel groups as well.
Mixed operations, generator branches and races keep their existing scheduling rules.
Keep large payloads outside workflow history.

A checkpoint stores a copy of the result. For a page with links, the worker copies both
the record and its links array. It can reuse that copy while encoding the answer. After
a crash the replacement validates the saved record again. Freezing your own page object
does not skip those checks or raise the result size limit.
