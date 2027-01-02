# Context

A download has two waits: one for the response and another for its body. If the caller leaves or runs out of time,
both waits should stop, and anything the download opened should still close. A Context carries the cancellation
signal, deadline, clock and cleanup for related work. Your function still returns the downloaded text.

## Install

Use native JSR imports in Deno or use the JSR CLI in an npm-compatible project. If you install from npm directly,
configure the [JSR compatibility registry](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for packages that depend on other JSR libraries.

```sh
deno add jsr:@okikio/context    # Deno
npx jsr add @okikio/context     # JSR in an npm-compatible project
npm install @okikio/context     # npm registry
```

Import the package as `@okikio/context` after installing it. Select an adapter that your runtime provides when an
example uses host-specific APIs. [Run an example in your own project](https://github.com/okikio/utils/blob/main/docs/05-runtime.md#run-a-portable-example-in-your-own-project).

An owned context also releases resources registered with `use`, `adopt`, and `defer`. Pass a context to work that should
borrow that lifetime. Create a child when the work needs an independently closable lifetime.

An `AbortSignal` is a notification that work should stop. It only affects operations that read it. A **deadline** is the
latest allowed time; reaching it aborts the signal. **Cleanup** is the separate work of closing a reader, timer or client.
The code that creates the context owns that cleanup and must await it before treating the operation as finished.

For coding agents, see the [cancel work and release its resources skill](./skills/cancel-work-with-okikio-utils/SKILL.md).

## Download with a budget

Pass `request.signal` to `fetch` when the caller already sets the deadline. Use `context.timeout`
for a tighter child deadline. Add request fields with `context.extend` when the lifetime should
stay the same.

The child allows two elapsed seconds for both the request and the body read. The `data:` URL supplies real offline
input. Context uses the owned local Temporal and disposal implementations when needed; importing it changes no globals.

After installing the package, save this example as `download-text.ts` and run `deno run download-text.ts`.
For the JSR installation, also run `deno add jsr:@okikio/duration`.

```ts runnable=download-text.ts
import * as context from '@okikio/context';
import { sec } from '@okikio/duration';

await using request = context.create({ id: 'profile' });
// The child gets the shorter deadline; disposing it will not cancel the parent
// request.
await using download = context.timeout(request, sec(2));
// Passing the signal lets the I/O observe cancellation. Creating a context
// alone cannot stop fetch.
const response = await fetch('data:text/plain,Ada', {
  signal: download.signal,
});
if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);
const name = await response.text();
console.log(name);
```

```text output
Ada
```

The `id` labels this operation in snapshots and diagnostics. It is not a globally registered owner or an access token.
Reuse an existing request or job ID when you have one. Otherwise choose a useful local label, as this example does.
The default clock is real time; no clock, registry or global polyfill setup is needed for ordinary work.

`timeout()` returns the child immediately. Two events can happen after that, and each has a different job:

| Event | What the download observes | What happens to cleanup |
| --- | --- | --- |
| The deadline arrives while the download is active | The child's signal asks the download to stop. Pass that signal to the I/O so it can respond. | The signal alone does not run the cleanup stack. |
| Execution leaves the `await using` scope | The child ends and its timer is cancelled. The parent request remains open. | The scope waits for the child's registered cleanup. |

Both rules matter on the slow path: the deadline gives a blocked read a way to stop, and leaving the scope gives its
owner a way to join cleanup before returning.

## Choose the operation you need

| Job                               | API                                                      | Lifetime                                                                            |
| --------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| Own a request or job              | `create({ id, signal?, clock?, deadline? })`             | Caller disposes the returned owner.                                                 |
| Give nested work a shorter budget | `timeout(parent, sec(2))` or `deadline(parent, instant)` | Child cannot extend its parent's deadline.                                          |
| Attach a typed capability         | `extend(ctx, { progress: reader })`                      | Borrows the source lifetime and preserves its existing fields.                      |
| Wait within a budget              | `sleep(ctx, min(2))`                                      | Uses the supplied clock and cancellation; long waits use timer slices.              |
| Check remaining time              | `remaining(ctx)`                                         | Returns the exact duration, including nanoseconds. No deadline returns `undefined`. |
| Carry identity across a queue     | `snapshot(ctx)` and `restore(snapshot)`                  | The receiver creates a new local owner and signal.                                  |
| Publish local state               | `state.create(value)`            | Cell owns writes and completion; reader borrows observation.                        |
| Publish saved state               | `await state.open({ store, contract, value, initial? })` | Owner saves before publication and joins active I/O when disposed.                  |
| Observe an EventTarget            | `fromEvents(target, type, { signal })` or `events.from`    | Each subscriber owns one listener and borrows the target.                           |

For focused imports, use `@okikio/context/state` and `@okikio/context/events`. Their functions and types are identical
to the root families. Native event targets retain native event types; structural mocks do not require DOM constructors.
Ordinary imports install no globals or timers.

## Add fields to the same request

`context.extend(request, fields)` returns a new, shallowly frozen object. The
request stays unchanged. Each extension borrows the same signal, clock and cleanup
methods. Even a detached `const wrap = email.wrap` registers with the original owner.
Use `context.clone` for a separate lifetime. `context.with` and `context.view` are aliases of `context.extend`.

**Use `const` for extensions.** If you write `await using email = context.extend(request, fields)`,
leaving that block disposes the original request. Its signal aborts, and its cleanup runs once,
even if the outer scope disposes it again. A parameter typed as `Context` exposes no disposal
method. Use `await using child = context.clone(request)` for an independent cleanup boundary.

Save as `request.ts` and run `mise exec -- deno run request.ts`.

```ts runnable=request.ts
import * as context from '@okikio/context';

await using request = context.create({ id: 'invoice' });
const account = request.with({ accountId: 42, locale: 'en' });
const email = account.extend({ locale: 'fr' as const });

const recipient: number = email.accountId;
const language: 'fr' = email.locale;
console.log(recipient, language, account.locale);
console.log(email.signal === request.signal);
```

```text output
42 fr en
true
```

TypeScript keeps the fields you omit and uses the new type for each field you
replace. Added properties are read-only. You cannot replace the request ID,
signal, clock, deadline, instrumentation or cleanup operations. Objects stored
in fields are still shared. Extending a context does not deep-copy them.

## Publish progress without sharing mutation

The owner keeps the cell. A renderer receives only its `reader`; it can read the latest value or subscribe through the
owned Observables package. The subscription follows the screen signal, so leaving the screen stops that observation
without stopping the work.

Save this complete variation as `observe-state.ts` and run `mise exec -- deno run observe-state.ts` after the same checkout setup.

```ts runnable=observe-state.ts
import * as context from '@okikio/context';

using progress = context.createState({ completed: 0, total: 4 });
const screen = new AbortController();
using subscription = progress.reader.changes.subscribe({
  next: ({ value }) => console.log(`${value.completed}/${value.total}`),
  error: (error) => console.error(error),
}, { signal: screen.signal });
progress.set({ completed: 1, total: 4 });
screen.abort();
progress.set({ completed: 2, total: 4 });
```

```text output
1/4
```

`reader.get()` reads the current value. `reader.changes` emits future changes and completes when the cell closes; it
does not replay old changes. `reader.subscribe(callback, { immediate: true })` also supports an initial callback.
Payloads remain borrowed values. Replace them through `set` or `update`; mutation inside an existing value cannot create
a revision. Use the existing `@okikio/observables` operators when transforming or filtering changes.

### Read the current value or transform a stream

Use `state.map` when another caller needs `get()` between updates. It computes once now,
then follows the source until you dispose it. `state.select` is the older spelling.
For events, use the existing `pipe` and operators from `@okikio/observables`.

```ts runnable=stream-percent.ts
import * as state from '@okikio/context/state';
import { filter, map, pipe } from '@okikio/observables';

using pages = state.create(1);
using percent = state.map(pages.reader, (count) => count * 4);
const milestones = pipe(
  state.values(percent),
  filter((value) => value % 20 === 0),
  map((value) => value + '%'),
);
const logged = milestones.forEach((text) => console.log(text));
pages.set(5);
console.log(percent.get()); // 20 immediately
percent[Symbol.dispose](); // completes the source
await logged; // lets the pipeline deliver '20%'
```

```text output
20
20%
```

`state.values(reader)` emits the current value on subscription and then follows updates.
A closed reader gives its final value once and completes. For future changes only,
pipe `reader.changes` to access `previous`, `value` and `revision`. Unsubscribing
a pipeline leaves the mapped reader running. Closing `pages` stops new writes but does
not dispose `percent`. Use `using` or `request.wrap` for each owner. When a pipeline must
deliver its last value before returning, close its source and await its consumer as above.
Use a plain Observable for a sequence that needs no current value.

### Choose between fields and state

Use `context.with(request, { site })` when a worker only needs a site name.
A later override leaves existing workers on their original site. Use a cell when workers
must see the same count change over time. Sharing its reader also shares the current revision.
A cell with no listeners needs no event bus. Ordinary callback subscriptions use the bus directly.
The read-only Observable is created when someone asks for `changes`. The bus stays
private because its `events` getter would also give callers `emit` and `close`.

The owner can inspect `cell.observerError` after a subscriber throws. If its optional
`onError` handler returns a promise, a rejection replaces the diagnostic. Neither kind
of failure undoes an accepted update. Use an awaited activity for writes that must succeed.

### Who can write and who closes the cell?

`with` and `extend` borrow fields. Both work as request methods or as `context.with(request, fields)`.
`request.wrap(resource)` (also called `use`) returns the same object and schedules disposal.
Register it once. For a plain cleanup callback, use `request.defer(callback)`.
An extension shares that cleanup stack. A `context.clone(request)` has its own stack and a linked
signal. It inherits standard context data only. Pass custom fields to the clone explicitly.

```ts runnable=stream-input.ts
import * as context from '@okikio/context';
import * as state from '@okikio/context/state';
import { map, Observable, pipe } from '@okikio/observables';

await using request = context.create({ id: 'index' });
const worker = request
  .with({ pages: request.wrap(state.create(0)) })
  .extend({ site: 'example.org' });
worker.pages.update((count) => count + 1);

// Only the reader crosses this boundary. No writer or disposal method escapes.
const display = request.with({ pages: worker.pages.reader });
console.log(display.pages.get()); // 1
const counts = pipe(display.pages.changes, map((change) => change.value));
const logged = counts.forEach((count) => console.log(count));

// Start reading before writing. A TransformStream writer can wait for a reader.
const stream = new TransformStream<number, number>();
const writer = stream.writable.getWriter();
const written = writer.write(2);
for await (const count of Observable.from(stream.readable)) {
  worker.pages.set(count); // log prints 2
  break; // this example consumes one item and cancels the input
}
await written;
writer.releaseLock();
worker.pages[Symbol.dispose]();
await logged;
```

```text output
1
2
```

The first `cell.reader` access creates a read-only view. Reuse it or pass it to the screen.
Reading `get()` needs no stream. The first `subscribe` or `changes` access creates the event bus.
Only `changes` creates the cached Observable. Use `for await (const count of counts)` to receive
future updates. Start that loop before the producer and break or close the cell to finish it.
A loop that waits for disposal at the end of its own scope can wait forever.

A revision counts accepted writes. During a batch, three writes can produce one notification
with a revision jump of three. A write past `Number.MAX_SAFE_INTEGER` throws before changing the
value. A cell holds the latest value by reference, including after close. Release the reader
too when you no longer need that value.

### Attach progress to a request

The request owns the cell through `wrap`. Workers receive only the reader. They can read
a count immediately and listen for updates without permission to set the count or close the cell.

```ts runnable=request-progress.ts
import * as context from '@okikio/context';
import * as state from '@okikio/context/state';

await using request = context.create({ id: 'upload' });
const counter = request.wrap(state.create(0));
const upload = context.with(request, { progress: counter.reader });
using subscription = upload.progress.subscribe(({ value }) =>
  console.log(value)
);
console.log(upload.progress.get());
counter.set(1);
```

```text output
0
1
```

`state.create`, `context.state.create` and `context.createState` call the same factory.
The root name `state` already groups `create`, `open`, `map` and `combine`.
Use `state.open` to save a value between requests. Use an ordinary Observable for events
that need no current value, revision or batching. The cell exposes `reader.changes` as an
Observable so a subscriber cannot publish or close the private event bus.

## Report progress on a request

When several steps report counts, attach the operation once. The reporter
belongs to the request. A later view can add fields without opening another
reporter or moving cleanup to the worker. Install `@okikio/telemetry` too.
Save the example as `report-counts.ts` and run `mise exec -- deno run report-counts.ts`.

```ts runnable=report-counts.ts
import * as context from '@okikio/context';
import * as instrument from '@okikio/telemetry/instrument';
import * as progress from '@okikio/telemetry/progress';

const counts = new Map<string, number>();
const sink = progress.latest({
  bytesPerRun: 4096,
  async write(key, snapshot) {
    counts.set(key.run, snapshot.done);
  },
});
const trace = instrument.create({ reporter: sink });
await using owner = context.create({ id: 'import', instrument: trace });
const ctx = context.extend(owner, {
  report: context.method(progress.report),
});

ctx.report({ done: 3, total: 10 });
await trace.flush();
await sink.flush();
console.log(counts.get('import'));
```

```text output
3
```

An overloaded reporter can drop progress. Use the saved job result to decide
whether the import completed. A detached method stays bound to the view it
came from. Ordinary methods keep their original receiver, including private fields.

## Reuse a method on a derived view

**Plain functions work.** Use a function as a field when callers supply all its arguments.
Mark it with `context.method` only when the current view must supply the first argument.

```ts runnable=method-arguments.ts
import * as context from '@okikio/context';

function label(view: context.Context & { site: string }, page: number) {
  return view.site + '/' + page;
}

await using request = context.create({ id: 'links' });
const live = request.with({
  site: 'live',
  label,
  link: context.method(label),
});
const preview = live.with({ site: 'preview' });
console.log(preview.label(live, 2)); // live/2, you chose the view
console.log(preview.link(2)); // preview/2, the method supplies it
```

```text output
live/2
preview/2
```

An ordinary class method keeps its original instance so it can read private fields.
Overriding a field on a view leaves that instance alone.


For one request, call `progress.report(owner, { done: 3, total: 10 })` directly. Use `context.method`
when the same function needs to read different settings on different views.
For example, a link builder that closes over the original URL would keep sending
preview links to the live site. Here each view supplies its own URL.

Save as `links.ts` and run `mise exec -- deno run links.ts`.

```ts runnable=links.ts
import * as context from '@okikio/context';

await using owner = context.create({ id: 'links' });
const live = context.extend(owner, {
  base: 'https://example.org/',
  link: context.method((
    ctx: context.Context & { base: string },
    path: string,
  ) => new URL(path, ctx.base).href),
});
const preview = context.extend(live, { base: 'https://preview.example.org/' });
const { link } = preview;
console.log(live.link('report'));
console.log(link('report'));
```

```text output
https://example.org/report
https://preview.example.org/report
```

`context.method` marks `link` as a function whose first argument comes from the
object you read it from. An ordinary function keeps its original receiver.
TypeScript checks that `base` exists and stays a string while `link` depends on it.
Replacing both together is safe. Keep the inferred type when passing a view along.
A cast or an explicit plain function type can erase this dependency.
The two views share cancellation and cleanup. Reading `preview.link` binds
`preview` as the first argument, even when another function calls `link` later.

## Save progress and reopen it

A stored cell exposes the same reader, while `set`, `update`, and `reload` return Promises. Register it with the
operation that owns its work. That operation's disposal stops new writes, completes observations, and awaits any active
save. The backing store remains borrowed and keeps its saved value.

Save this complete variation as `reopen-state.ts` and run `mise exec -- deno run reopen-state.ts` after the same checkout setup.

```ts runnable=reopen-state.ts
import * as context from '@okikio/context';
import * as state from '@okikio/context/state';
import * as stores from '@okikio/storage/state';
import * as schema from '@okikio/schema';

const store = stores.memory();
const value = schema.object({
  completed: schema.number({ integer: true, minimum: 0 }),
});
{
  await using operation = context.create({ id: 'catalog' });
  const progress = operation.use(
    await state.open({
      store,
      contract: 'catalog.progress.v1',
      value,
      initial: () => ({ completed: 0 }),
      signal: operation.signal,
    }),
  );
  const display = context.extend(operation, { progress: progress.reader });
  await progress.update((current) => ({ completed: current.completed + 1 }));
  console.log(display.progress.get().completed);
}
await using reopened = await state.open({
  store,
  contract: 'catalog.progress.v1',
  value,
});
console.log(reopened.reader.get().completed);
```

```text output
1
1
```

The memory adapter retains one encoded snapshot in the reused store object. It does not survive process restart. The Web
Storage and PostgreSQL adapters select a durable host key explicitly; their concurrency and retention rules are
documented in [Storage state](https://github.com/okikio/utils/blob/main/packages/storage/state/README.md). A failed write never appears as a successful local update.
Conflicts and uncertain commits require explicit reconciliation with `reload` before another mutation.

That save-before-display order matters when a database accepts a write but the connection drops before returning its
answer. The reader keeps its previously accepted value until the owner reconciles the saved record:

```mermaid
flowchart TD
  Loaded["Loaded value and saved version"] --> Save["Validate candidate and conditionally save"]
  Save -->|Acknowledged| Reader["Publish new reader value"]
  Save -->|Conflict or unknown commit| Previous["Keep previous reader; require reload"]
  Previous --> Reload["Load and validate actual saved value"]
  Reload --> Reader
```

The arrows show publication order, not an automatic retry. `cell.version` identifies a saved envelope; compare it only
for equality. `reader.revision` counts local publications for observers and starts again at zero on a new owner. A new
notification revision therefore does not prove a particular database write succeeded.

## Observe a host event within a lifetime

This example subscribes to a borrowed EventTarget. The same function accepts a native element, Worker, socket, or typed
mock that implements the listener contract.

Save this complete variation as `observe-events.ts` and run `mise exec -- deno run observe-events.ts` after the same checkout setup.

```ts runnable=observe-events.ts
import * as context from '@okikio/context';

const screen = new AbortController();
const target = new EventTarget();
const updates = context.fromEvents(target, 'update', { signal: screen.signal });
using subscription = updates.subscribe({
  next: (event) => console.log(event.type),
});
target.dispatchEvent(new Event('update'));
screen.abort();
target.dispatchEvent(new Event('update'));
```

```text output
update
```

Use `context.fromEvents(target, 'update')` when the subscription alone sets the lifetime.
`context.fromEvents(request, target, 'update')` still takes cancellation from the request.
The Observable attaches a listener when subscribed. Unsubscription removes that listener; context cancellation removes
it and completes the observation. `once` also removes it before completion, including for a mock that emits while
registering. Observing a socket does not acquire ownership of the socket itself.

Read the [usage guide](https://github.com/okikio/utils/blob/main/docs/context/README.md) for ownership, exact time, observer failures, transport, and
cancellation rules, and the [stored-state guide](https://github.com/okikio/utils/blob/main/docs/context/state.md) for commits, codecs, and
restart. Source contracts are in [types.ts](./types.ts), [state.ts](./state/mod.ts), and [events.ts](./events.ts).

## Choose the owner for each operation

A request, an editor and an import can each use Context for cancellation and cleanup. These are separate lifetimes,
not stages that transfer one live owner. A saved draft can outlive its request; reopening that data creates a new local
view, not a continuation of the old request's cancellation signal or cleanup stack.

Pass a borrowed context into ordinary functions. Create a child for independently closable work. Add Storage only for
saved state and Task only when pause/resume control is required.

Cancellation requests cooperation. It does not roll back a write or prove cleanup completed; await the owner disposal
and the operation result separately.

## Choose an entry point

Use the table to find a focused import for the job you need. Contract links open the exact public source, including its
options and types.

| Import                   | Use it to                                                                        | Exact contract          |
| ------------------------ | -------------------------------------------------------------------------------- | ----------------------- |
| `@okikio/context`        | Use the package entry shown in the complete examples above.                      | [Contract](./mod.ts)    |
| `@okikio/context/testing` | Advance a logical clock within explicit step and microtask budgets. | [Contract](./testing.ts) |
| `@okikio/context/types`  | Import public types for this capability; this entry does not start work.         | [Contract](./types.ts)  |
| `@okikio/context/state`  | Own local or stored state and lend read-only observations.                       | [Contract](./state/mod.ts)  |
| `@okikio/context/events` | Observe a borrowed event target and remove listeners when the subscription ends. | [Contract](./events.ts) |

## Derive a percentage from the same progress

A reader that shows a value derived from another cell cannot change that cell. Only the source owner can write to it.
Close the derived reader when the view closes so it removes the subscriptions it opened. Closing the source alone
does not close the derived reader.

Save this example as `display-percent.ts` and run `mise exec -- deno run display-percent.ts` after the checkout setup.

```ts runnable=display-percent.ts
import * as state from '@okikio/context/state';

using progress = state.create({ completed: 0, total: 10 });

// The display can read and subscribe to the percentage. Only the progress owner
// can write.
using percent = state.map(
  progress.reader,
  ({ completed, total }) => completed / total,
);
using display = percent.subscribe(({ value }) => console.log(value));

progress.set({ completed: 5, total: 10 });
```

```text output
0.5
```

`combine([readerA, readerB], project)` observes current values when either source changes. Separate source updates can
produce intermediate combinations; this is not a transaction across cells. Equality follows normal cell options. Initial
mapping failure throws before subscribing. If a later reader rejects subscription, the mapped reader releases any earlier
subscriptions it acquired; an error in that release remains visible alongside the registration error. Later mapping
or equality failure keeps the last accepted value and is available on `error`; `onError` is isolated. The mapped reader has
no `set` or `update` method. Its payloads remain borrowed.

## Sleep for a duration or pause until an event

Only the code awaiting the promise pauses. Other work on the same request continues.

- `await context.sleep({ seconds: 1 })` waits for elapsed time on the system clock.
- `await context.sleep(request, { seconds: 1 })` uses the request clock and stops on cancellation.
- `await context.pause(register)` finishes the first time the producer calls
  `resume()`. You choose the event when registering. Add `request` first to cancel the wait.
- `context.events.from(target, 'free')` observes repeated events and carries their payloads.

```ts runnable=queue-ready.ts
import * as context from '@okikio/context';

const queue = new EventTarget();
const ready = context.pause((resume) => {
  queue.addEventListener('free', resume);
  return () => queue.removeEventListener('free', resume);
});
queue.dispatchEvent(new Event('free'));
await ready; // The listener is already gone.
console.log('ready');
```

```text output
ready
```

Without a request, a silent producer can leave the promise pending indefinitely.
`wait` and `waitFor` remain aliases for `sleep` and `pause`.
Cancelling a callback wait also removes the listener. Use `context.msUntil(target, request.clock.now())` only when
adapting an absolute instant to a bounded millisecond timer.

See [waiting and iteration](https://github.com/okikio/utils/blob/main/docs/context/README.md#wait-for-a-slot-or-follow-many-events)
for a complete example and [memory ownership](https://github.com/okikio/utils/blob/main/docs/context/retention.md)
for the references a reader or view keeps alive.

## Advance a test clock within a finite budget

For deterministic simulations, use `clock.next()` for just the earliest target. The `@okikio/context/testing`
module provides `pending(clock)` and `advanceUntilIdle(clock, { maximumSteps, maximumMicrotasks })`.
Both budgets are explicit. The latter advances to the
next sleep target and allows the chosen number of microtask turns between steps. It throws when sleepers remain after
the step budget. Clock-idle means no sleepers were visible after those turns; it does not imply native I/O or arbitrary
application promise chains have completed. Keep and join the application work separately, and cancel it when a
simulation hits its budget.

## Reopen progress after its saved shape changes

The saved progress record originally contains only `completed`. A newer application also needs `total` to derive its percentage. The migration below converts that same record directly and saves the new representation before lending a reader. The explicit `total: 4` is this application's known import size, not a value inferred by Storage.

Save this as `migrate-progress.ts` and run `mise exec -- deno run migrate-progress.ts` after the same setup.

```ts runnable=migrate-progress.ts
import * as schema from '@okikio/schema';
import * as state from '@okikio/context/state';
import * as stores from '@okikio/storage/state';

const store = stores.memory();

// Write the old representation so the conversion starts from actual saved data.
const LegacySchema = schema.object({
  completed: schema.number({ integer: true, minimum: 0 }),
});
{
  await using old = await state.open({
    store,
    contract: 'catalog.progress.v1',
    value: LegacySchema,
    initial: () => ({ completed: 1 }),
  });
}

// Describe one direct conversion; the new total comes from this application's
// known import size.
const CurrentSchema = schema.object({
  completed: schema.number({ integer: true, minimum: 0 }),
  total: schema.number({ integer: true, minimum: 1 }),
});
const convert = state.migration(
  'catalog.progress.v1',
  LegacySchema,
  ({ completed }) => ({ completed, total: 4 }),
);

// Opening validates and saves the converted representation before returning a
// reader.
await using progress = await state.open({
  store,
  contract: 'catalog.progress.v2',
  value: CurrentSchema,
  migrations: [convert],
});

// A mapped reader copies the percentage for display; progress remains the only
// writer.
using percent = state.map(
  progress.reader,
  ({ completed, total }) => completed / total,
);
console.log(percent.get());
await progress.update((current) => ({ ...current, completed: 2 }));
console.log(percent.get());
```

```text output
0.25
0.5
```

The source owner still controls writes. The mapped reader subscribes to that reader and owns only its subscription. Disposing it does not close the stored cell. This is an in-process composition example; the following race and uncertain-commit rules come from the stored-cell contract, not from this successful run.

The migration validates the old payload through its schema or codec, converts it once, then validates/encodes/decodes
the current representation. It conditionally saves against the exact loaded version before exposing a reader or
replacing its value during `reload`. No match, duplicate old contracts or invalid conversion reject. There is no
inferred version order or automatic migration chain.

Two concurrent conversions can run, but only one conditional save may win in an atomic store. The loser gets
`ConflictError`; conversion is not automatically replayed. Keep conversion free of external effects because an explicit
reopen or reload after a conflict may run it again. Web Storage retains its documented single-writer restriction.
Migration does not grant it cross-tab atomicity.

A lost acknowledgement produces `CommitError` with the candidate version and unknown outcome. Inspect or reopen/reload
the store to reconcile it; do not repeat an external effect or arbitrary updater. A reload conflict or uncertain commit
sets `needsReload`, preserving the last accepted reader value until reconciliation. The envelope version and application
contract are independent from the reader's local notification revision. Existing stores remain borrowed and usable after
a cell closes.

## Measure readers, clocks and progress

The focused benchmarks measure 1–10,000 mapped readers, clock sleepers and observer delivery. The benchmark compares
against manual reader/cell composition; callback versus Observable delivery. Snapshot migration through Storage remains
a root workflow.

From the repository root, run the package's tests before you collect timings:

```sh
deno task --cwd=packages/context test
deno task --cwd=packages/context bench
```

These commands use package-owned fixtures and development dependencies. The
[benchmark protocol](https://github.com/okikio/utils/blob/main/docs/benchmarks/01-running.md#choose-a-comparison-that-answers-the-question) explains fair
comparisons, raw report collection and the limits of local measurements.
