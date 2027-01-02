# Give related work a shared lifetime

An operation can have one useful result and several supporting concerns: a cancellation signal, a deadline, a clock, and
resources to close. Context carries those concerns while the operation keeps its ordinary parameters and result.

The request closes its Context when it ends. Helpers can use that same Context or create a child when their
work needs to end sooner and run its own cleanup. Use a view to attach fields while keeping the same cleanup
and deadline. A view adds no timer. Use `const` for `context.extend` or its alias `context.with`.
Using `await using` on an extension of an owner closes the same request when the block ends.
[Attach progress](../../packages/context/README.md#attach-progress-to-a-request) to share a
read-only value while the request owns the cell and closes its subscriptions.

## Give a download its own deadline

Create a child lifetime for a download and pass its signal to the request. The child owns its deadline and cleanup; the
parent remains available for other work after the child closes.

Run from this checkout after `mise run prepare`. Save the runnable block as `download-text.ts` at the checkout root and use
`mise exec -- deno run download-text.ts`.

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

`profile` is a caller-chosen label for this operation, not a registration or a globally unique address. If the request
already has an ID, use it here so snapshots and diagnostics can be connected to that request. Context supplies its own
real-time clock and local cleanup implementation; ordinary callers do not install globals or build a registry.

The program prints the response body. `await` waits for each Promise (a result that will arrive later). `await using` also gives the block a cleanup boundary: leaving it waits for the child to release its timer and registered resources. The data URL works offline; a real network URL additionally needs Deno network permission.

The download has three separate events: the signal can request a stop, Fetch can settle, and cleanup can finish. They
are not interchangeable. Read the following sequence from top to bottom; it shows the deadline path and omits response
formatting. A successful read also reaches the same final cleanup.

```mermaid
sequenceDiagram
    participant Owner as Request owner
    participant Child as Download context
    participant Fetch as Fetch operation
    Owner->>Child: Create child with a two-second budget
    Child->>Fetch: Supply the child's signal
    Child-->>Fetch: Deadline aborts the signal
    Fetch-->>Owner: Reject the awaited operation
    Owner->>Child: Leave await using block
    Child-->>Owner: Timer and registered cleanup have finished
```

If Fetch or another operation ignores the signal, the stop request cannot make it terminate. The owner must account for
that work rather than treating the notification as proof of completion.

## Choose the lifetime and observation owner

| Value                 | What it permits                                                      | Who closes it                                                  |
| --------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------- |
| `Context`             | Read identity, signal, clock, deadline, and borrowed instrumentation | The source owner                                               |
| `Owned`               | Context plus registration and awaited cleanup                        | The code that created it                                       |
| `state.Reader<T>`     | Read and observe progress                                            | The cell owner closes the source; subscribers close themselves |
| `state.Cell<T>`       | Replace values and complete observations                             | The code responsible for updates                               |
| `state.StoredCell<T>` | Persist replacements, reload, and lend the ordinary reader           | Its owner awaits disposal to join active storage work          |
| Event Observable      | Observe a borrowed producer during a lifetime                        | Subscription or abort removes the listener                     |

Cancellation asks cooperative work to stop. Disposal releases resources and joins registered cleanup. An operation that
ignores its signal can continue; no context can interrupt an indivisible synchronous call or terminate another process.

A local cell updates immediately. A stored cell waits for storage to confirm the write before readers see
the new value. Closing the cell leaves the saved value in its storage slot and leaves a shared database pool
open. See [stored state](./state.md) to reopen a value after you close the first cell.

Use the [state and event examples](../../packages/context/README.md#publish-progress-without-sharing-mutation) after the download above. Use Task when the operation itself needs pause, resume, and a terminal result handle.

Create one owner at the place that controls the operation. Give each helper the smallest view it needs. The helper's
return value remains its useful answer; context supplies the lifetime around that answer.

## Extend a request or start a child

`clone(parent)` (also called `child`) creates a new cleanup stack and signal linked to the parent. Standard identity, clock, instrumentation,
and deadline fields are inherited. A child can shorten its deadline, never extend the parent's deadline. Custom
application capabilities are not automatically copied into a new child.

Use `context.extend` when the operation stays the same and another function needs more information.
For example, attach the account once, then pick a language for just one email.

```ts
const account = request.with({ accountId: 42, locale: 'en' });
const email = account.extend({ locale: 'fr' as const });
```

TypeScript knows `email.accountId` is a number and `email.locale` is the literal `'fr'`.
The account still uses `'en'`. Both contexts share the request's signal and cleanup.
Only the outer object is frozen. Nested values are shared and getters still run on their source.
Dispose the request once. Closing an extended owner would close that same request.

`context.view` is the same function. Both names preserve inherited getters, non-enumerable
properties and ordinary method receivers. Use [`context.method`](../../packages/context/README.md#reuse-a-method-on-a-derived-view)
when a function must read fields from the extended context.

Attach a read-only progress reader or an application client explicitly. Use Capability's `scope` when the operation
needs declared resource access, requirement interpretation, or effect acceptance. A context does not discover providers.

## Work in elapsed time

`timeout`, `wait`, and `TestClock.advance` accept the same Duration inputs. Constructors such as `ns(1)`, `sec(2)`, and
`days(1)` return ordinary Temporal durations. For these elapsed operations, a day means 24 hours and a week means seven
days. Months and years reject because they require a calendar choice. To express a calendar deadline, calculate the
absolute instant with an explicit zone and date, then pass it to `deadline`.

Nanoseconds remain exact when calculating an absolute target and when reporting `remaining`. Runtime timers use
milliseconds, so a positive fractional millisecond rounds up at the timer call. Long deadlines and waits are split into
slices of at most 2,147,483,647 milliseconds. The target instant remains authoritative after every slice; a timer slice
is never reported as the full remaining budget.

Use `delay(number, signal)` to wait from 0 to 2,147,483,647 milliseconds. Use `sleep(ctx, duration)` for longer
waits, for other elapsed units, or to use the Context's clock. In tests, use `TestClock` to advance time yourself
without waiting for the real clock.

## Wait for a slot or follow many events

Both calls work without a request. `sleep({ seconds: 1 })` uses the system clock.
`pause(register)` waits for the producer to call `resume()`. Only the caller awaiting
the promise pauses. Other work on the same request continues.
Pass a request first for cancellation. Existing `wait` and `waitFor` calls still work.

A worker might need one free slot before it starts a page, then a sequence of progress
events as the page loads. A promise settles once. An async generator can await that
promise and yield many values. The browser already dispatches to every listener.
Adding another event bus here would require another subscription and a shutdown policy.

```ts
import * as context from '@okikio/context';
import * as events from '@okikio/context/events';

await using request = context.create({ id: 'page' });
const queue = new EventTarget();

const slot = context.pause(request, (resume) => {
  queue.addEventListener('free', resume);
  return () => queue.removeEventListener('free', resume);
});
queue.dispatchEvent(new Event('free'));
await slot;

async function* updates(target: EventTarget, signal: AbortSignal) {
  yield* events.from(target, 'progress', { signal });
}

const pages = updates(queue, request.signal);
const first = pages.next();
queue.dispatchEvent(new Event('progress'));
console.log((await first).value?.type); // progress
await pages.return();
```

The queue must check availability when registering if it can become ready before a listener joins.
`pause` records the first resume or abort. A queue may resume immediately, before returning its cleanup.
The promise settles after registration and removal. A cleanup failure rejects it. `Promise.withResolvers`
lets those callbacks settle one promise. `Promise.all` would wait for every input, including a cancellation
that might never happen.

Use `for await` and `break` for repeated events. If already blocked in `next()`, abort the supplied
signal to complete the source. A queued `return()` alone can wait behind that pending read.
Omit the signal when the subscriber owns the whole lifetime. Iteration and live timers reside in
this process. Store a durable workflow timer or step when a replacement worker must resume it.

| What should finish? | Use | What happens on cancellation or timeout? |
| --- | --- | --- |
| A duration | `sleep(request, duration)` | Checks before suspension and on wake, even if the timer and cancellation raced. |
| A queue registration | `pause(request, register)` | Unlinks the callback. The queue owns the work. |
| My interest in a shared promise | `observe(signal, promise)` | Rejects with the signal reason. A later rejection is consumed. |
| A shutdown grace period | `settles(promise, ms)` | Returns false on timeout. Either fulfillment or rejection counts as settled. |

`SystemClock` reads real instants and sleeps on the host. `TestClock` implements the same two operations
under manual control. `msUntil(target, now)` rounds up the next slice. `check(request)` also compares
the deadline with the clock because synchronous work can cross the deadline before timers run.

## Cancel, then release what is owned

Pass `ctx.signal` into Fetch and other cooperative I/O. Use `check(ctx)` between synchronous steps. It reports deadline
expiry or wraps the signal reason in `ContextCancelledError`, whose `reason` retains the original value, including
`null`. Low-level clock sleeps and `observe(signal, promise)` preserve the signal reason directly.

A signal abort alone does not dispose registered resources. Dispose the owner with `await using` or await
`owner[Symbol.asyncDispose]()`. Cleanup runs in reverse registration order. Repeated disposal joins the same work.
`closed` reports that cleanup has finished; the disposal Promise carries cleanup failure. Register cleanup with the
owner that actually acquired the resource. A child never disposes its parent's borrowed clients.

`observe(signal, promise)` stops waiting after cancellation but cannot terminate or join the underlying operation.
`settles(promise, milliseconds, clock)` reports whether fulfillment or rejection occurred before a clock timeout; it
also does not terminate that work. Use these only when the caller has a policy for the work that remains active.

## Observe progress and host events

State cells separate mutation from observation. A reader has `get`, `revision`, callback `subscribe`, and Observable
`changes`. Equal values do not advance revisions. `batch` coalesces synchronous updates and does not roll back committed
values if the callback throws. There is one pending aggregate; reentrant notifications are bounded to 32 passes by
default. Values remain borrowed rather than recursively proxied or frozen.

Callback subscriber failures cannot veto a committed state update. `observerError` retains the latest failure and
`onError` can report it. The Observable facade uses the owned Observables library's error/completion contract. Async
work started by a subscriber remains that subscriber's responsibility.

`state.open` lends the same reader while owning asynchronous saved changes. Register that owner with
`ctx.wrap(await state.open({ ..., signal: ctx.signal }))` when the context controls the writes. Await each mutation to
learn its storage outcome. A separate screen can observe the reader with its own signal and leave without closing the
writer. The [stored-state guide](./state.md) explains representation, conflict recovery, and disposal during
I/O.

`events.from` is a cold adapter: each subscriber owns one listener. It supports native DOM event type inference and
structural typed mocks without realm-specific constructor checks. Abort completes the observation and detaches its
listener. Unsubscribe detaches just that subscription. The target stays borrowed. Listener options are captured when the
Observable is created.

## Restore transport data locally

`snapshot` contains identity and timing fields only. It carries no AbortSignal, resource handle, Observable, or live
instrument. `restore` creates a new local owner using the supplied clock, signal, and instrumentation. Connect remote
cancellation through an explicit protocol when required; serialization alone cannot propagate it.

The [package examples](../../packages/context/README.md) are runnable modules. Full field contracts are documented in
[types.ts](../../packages/context/types.ts); the [state](../../packages/context/state/mod.ts) and
[event](../../packages/context/events.ts) subpaths describe their independent APIs.

## Who closes it, who can see it, and who can change it?

```ts
import * as context from '@okikio/context';
import * as state from '@okikio/context/state';

await using request = context.create({ id: 'invoice' });
const rows = request.wrap(state.create(0));
const report = context.with(request, { progress: rows.reader });

rows.set(10);
console.log(report.progress.get()); // 10, even with no subscription
```

### Who can write and who closes the cell?

`with` and `extend` borrow fields. Both work as request methods or as `context.with(request, fields)`.
`request.wrap(resource)` (also called `use`) returns the same object and schedules disposal.
Register it once. For a plain cleanup callback, use `request.defer(callback)`.
An extension shares that cleanup stack. A `context.clone(request)` has its own stack and a linked
signal. It inherits standard context data only. Pass custom fields to the clone explicitly.

```ts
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
using log = counts.subscribe({ next: (count) => console.log(count) });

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

`request.wrap(value)` (also called `use`) registers a disposable on the request's cleanup stack
and returns the same value. Adding a field with `request.with` borrows it. Register a cell once
even when several views share it. Close the owner once.

If all you need is a stream of events, subscribe to an Observable directly. Keep a cell when you
also need a synchronous answer to “where are we now?” before anyone subscribed, inside a batch,
or after the producer closed. A batch can accept two writes and issue one notification.
The reader is a separate object because a TypeScript-only restriction disappears at runtime.
It cannot set or dispose the value. Objects inside it are still borrowed, so publish replacements.

## Why forward methods?

```ts
import * as context from '@okikio/context';

class Counter {
  #rows = 10;
  get total() {
    return this.#rows;
  }
  read() {
    return this.#rows;
  }
}

await using request = context.create({ id: 'counter' });
const report = context.with(request, new Counter());
const { read } = report;
console.log(report.total, read()); // 10 10
```

Object spread drops prototype methods and getters. Simply copying the method would make
`this` point to the view, which has no `#rows`. The view reads the getter on the counter and
forwards normal and detached calls to it. An explicit `read.call(otherCounter)` uses the other
counter. Use `context.method` only for an operation that needs to see the latest view's fields,
for example a formatter which should use the replacement locale after another extension.


## How a later view finds the right operation

`request.with({ page: 1 }).with({ page: 2 })` shares the original frozen owner's signal,
cleanup functions and deadline. `...lifetime.owner` copies those references once per view.
Inheriting from the first view would keep its old page alive. `copyFields` checks
descriptors to copy ordinary fields, skip overridden ones and forward getters without running
them during setup. Reading a getter later still uses its original instance.

`context.method(format)` gives the callback a separate callable identity. Passing `format`
unchanged elsewhere must still work. `operations.get(fn)` in
[fields.ts](../../packages/context/fields.ts) distinguishes these marked functions. When it
finds one, it passes the current view as the first argument. Each later extension gets a new
callable so an already detached callback still refers to the page it came from. An object with
a null prototype can be a weak key, but it cannot be called or fail with the targeted unbound
method error. See [which references keep a view alive](./retention.md).
