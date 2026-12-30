---
name: use-utils-context
description: Share cancellation, deadlines, and cleanup across related async operations. Use when integrating or debugging @okikio/context in TypeScript.
---

# @okikio/context

Chain `request.with({ locale: 'fr' }).extend({ priority: 2 })` to borrow fields.
Use `context.clone(request)` for a separate lifetime. Register a writable cell with
`const worker = request.with({ count: request.wrap(state.create(0)) })`.
Call `worker.count.set(1)` and pass only `worker.count.reader` to observers.
The result shares the request's lifetime and leaves the original fields intact.
TypeScript keeps existing fields and uses the new type for each override.
`context.with` and `context.view` are the same function. Use `const` for the result.
`await using` on an extension of an owner closes that owner too. For separate cleanup,
create a child with `context.clone`.

Use ordinary fields for fixed settings such as a site name. Use state only when readers
need a current value that changes, such as pages completed. A reader can subscribe to future
updates or read the current count immediately. Keep the writer with the request.

```ts
import * as context from '@okikio/context';
import * as state from '@okikio/context/state';

await using request = context.create({ id: 'upload' });
const count = request.wrap(state.create(0));
const worker = context.with(request, { progress: count.reader });
count.set(1);
console.log(worker.progress.get());
```

Use `using percent = state.map(worker.progress, (n) => n * 4)` for a value you can read
with `percent.get()`. To stream it, import `pipe` and `map` from `@okikio/observables`.
`pipe(state.values(percent), map((n) => n + '%'))` sends the current percentage on
subscription and follows updates. Use `worker.progress.changes` for future changes. Closing the request completes the original writer's stream. A mapped reader has its own
lifetime. Dispose it when finished or register it with `request.wrap` too. Operators can deliver
asynchronously. Await the consumer after closing the source if every value matters.
Keep a plain Observable when there is no current value to read.

For one delay use `await context.sleep({ milliseconds: 50 })`. Pass a request first to cancel it. For a queue use
`await context.waitForCallback(request, register)` and return a synchronous unsubscribe from `register`.
For multiple events use `context.fromEvents(target, 'change', { signal: request.signal })`
with `for await`. Abort the signal to end an outstanding read. Omit the signal for a manually
owned subscription. Use `context.msUntil(targetTime, request.clock.now())` for one timer slice.

Plain functions work as fields and keep their arguments. For one call, pass the context directly, as in `progress.report(request, { done: 3, total: 10 })`.
Use `context.method` inside `context.extend` when a helper must see fields on a
later view. A function read from a view stays bound to that view. For permissions
and delivery, use `ctx.check(rule)` and `ctx.emit(event, value, options)` on a
capability scope. Plain contexts still use `context.check(ctx)` for cancellation.

The request owns a lifetime. Give one operation a shorter deadline and pass its signal to the actual I/O. Close the child before returning the parent to its owner.

Install with `npm install @okikio/context @okikio/duration`
or `deno add jsr:@okikio/context jsr:@okikio/duration`.

## Limit a profile request

Pass `request.signal` to `fetch` when the caller already sets the deadline. Use `context.timeout`
for a tighter child deadline. Add request fields with `context.extend` when the lifetime should
stay the same.

```ts
import * as context from '@okikio/context';
import { sec } from '@okikio/duration';

await using request = context.create({ id: 'profile' });
await using download = context.timeout(request, sec(2));
const response = await fetch(url, { signal: download.signal });
const body = await response.text();
```

## Report counts from several steps

Install `@okikio/telemetry` from npm or JSR and configure the owner's
instrument with a reporter. The view keeps that same lifetime.

```ts
import * as progress from '@okikio/telemetry/progress';

const ctx = context.extend(request, {
  report: context.method(progress.report),
});
ctx.report({ done: 3, total: 10 });
```

Progress can be dropped. Await the operation for its result.

## Choose a task

- [Give a download one deadline](../limit-download-time/SKILL.md)
- [Cancel work and release its resources](../cancel-work-with-okikio-utils/SKILL.md)

## Look up an API

[Creating and closing contexts](references/lifetime.md) · [Clocks and cancellation](references/cancellation.md) · [Events](references/events.md) · [State](references/state.md) · [All imports](references/imports.md)

Use `const count = request.wrap(state.create(0))` to close a counter with a request.
Pass `context.with(request, { count: count.reader })` to a display. The view borrows fields,
so attaching a disposable without `wrap` leaves cleanup to its original owner. A pure stream
needs only an Observable. A cell also answers `get()` between events.
