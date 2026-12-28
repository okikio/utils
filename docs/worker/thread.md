# Call code in another execution environment

JavaScript normally runs your function on the calling thread. A long synchronous calculation can keep that thread
from responding to other requests or user input. Writing `async` or awaiting a Promise does not by itself move the
calculation to another thread. A **Worker** runs code in a separate execution environment and exchanges messages with
its caller. The caller can continue other work while the Worker calculates.

A small calculation usually does not justify the startup and messaging cost. The text counter below is intentionally
small so you can follow one complete request; it is not evidence that counting this sample is faster in a Worker.
Use the same communication model when a measured CPU-heavy operation needs that separation.

A text-analysis module can run in a Worker while its caller waits for a summary. The client sends checked input, matches
the reply to that request, and keeps cancellation and shutdown tied to the caller. A late reply must never complete a
different request.

A Web Worker is not a durable job worker. It isolates execution, but process loss still loses local state. Saved
workflow workers use a queue and recovery store.

## Send text to a Worker and read its summary

Keep the two named files together. The Worker counts the supplied text, while the main program owns the Worker and
awaits its reply. The printed word, paragraph, and character counts are results from that actual request.

After `mise run prepare`, run the main file with `mise exec -- deno run --allow-read main.ts`.

Save the companion module with its shown filename beside the main program. The example runner writes both files before
launching the Worker.

```ts support=thread.ts
import * as worker from '@okikio/worker/thread';
import * as schema from '@okikio/schema';
worker.serve({
  protocol: worker.protocol({
    request: schema.object({ title: schema.string(), text: schema.string() }),
    response: schema.object({
      title: schema.string(),
      words: schema.number({ integer: true, minimum: 0 }),
      paragraphs: schema.number({ integer: true, minimum: 0 }),
      characters: schema.number({ integer: true, minimum: 0 }),
    }),
  }),
  run(request) {
    const text = request.text.trim();
    return {
      title: request.title,
      words: text.match(/\S+/gu)?.length ?? 0,
      paragraphs: text.length === 0 ? 0 : text.split(/\n\s*\n/u).length,
      characters: request.text.length,
    };
  },
});
```

The main file opens that companion module and sends the text. Awaiting the request gives the checked summary; leaving
the owned scope closes the Worker.

```ts runnable=main.ts
import * as context from '@okikio/context';
import * as worker from '@okikio/worker/thread';
import * as schema from '@okikio/schema';
await using ctx = context.create({ id: 'thread-owner' });
// The session owns the thread. Scope exit waits for its cleanup; the module
// runs in that thread.
await using thread = worker.open(ctx, {
  module: new URL('./thread.ts', import.meta.url),
  protocol: worker.protocol({
    request: schema.object({ title: schema.string(), text: schema.string() }),
    response: schema.object({
      title: schema.string(),
      words: schema.number({ integer: true, minimum: 0 }),
      paragraphs: schema.number({ integer: true, minimum: 0 }),
      characters: schema.number({ integer: true, minimum: 0 }),
    }),
  }),
});
// Only checked data crosses the boundary. The caller's context carries
// cancellation for this request.
const summary = await thread.request(ctx, {
  title: 'Family photo notes',
  text: 'Ada keeps the family photo.\n\nLin records its date.',
});
console.log(
  `${summary.title}: ${summary.words} words in ${summary.paragraphs} paragraphs`,
);
console.log(`${summary.characters} characters`);
```

Expected output:

```text output
Family photo notes: 9 words in 2 paragraphs
50 characters
```

## Choose a native opener without changing the protocol

Use `@okikio/worker/thread` to send a checked request to a Worker and get its reply. The parent puts an ID on
each request so it can match the reply to the caller. The package checks inputs, replies, and declared failures.
It also coordinates cancellation and shutdown, and stops using a Worker when its messages break the protocol.

The default opener uses the Web `Worker` constructor. Tests or another host can inject a `WorkerFactory`, while
Deno-specific permission policy remains on the explicit `@okikio/runtime/deno/worker` subpath. This keeps the root
usable anywhere the standard Worker contract is available without embedding one runtime's options in the public model.

Use this utility only when the runtime resource is a Worker thread. A media or analysis package should still name the
concrete resource it exposes to its callers.

## Know what happens when a message is invalid or late

Each request carries a unique ID and a serialized context snapshot. The Worker creates local cancellation state for that
request and returns exactly one result, expected failure, or fault. Unknown IDs, duplicate active IDs, malformed
envelopes, and invalid response data invalidate the Worker because request correlation can no longer be trusted.

Cancellation before dispatch prevents a request from being sent. After dispatch, cancellation sends a cancel envelope
and retains the pending request until the Worker confirms that validation, execution, encoding and request cleanup have
settled. The request then rejects with `ContextCancelledError`; a progress message is not that confirmation.

The parent waits up to `cancelMs` for the Worker to confirm it has released the request. If the Worker does not
confirm, the parent retires it. The request rejects with `WorkerStoppedError`, which keeps the cancellation cause.
The host must wait for the Worker to stop before it reuses that slot. If termination or cleanup fails, the caller
sees the failure. See [completion includes cleanup](../../packages/worker/thread/README.md#completion-includes-cleanup).

Follow one request from the caller to its terminal receipt. The request ID associates the reply with the correct
pending call; cancellation is another correlated message, not a raw exception transported between threads:

```mermaid
flowchart TD
    A[Send request ID and input] --> B{Request path}
    B -->|Complete| C[Join request cleanup]
    C --> R[Return checked reply]
    B -->|Cancelled| D[Send cancel for request ID]
    D --> E{Receipt in time?}
    E -->|Yes| F[Cleanup confirmed]
    E -->|No| G[Retire and join host]
    F --> H[Reject cancelled request]
    G --> I[Reject stopped Worker]
```

The cooperative branch proves request cleanup finished. Forced retirement proves only what the host adapter can join;
it cannot guarantee that application code in the stopped Worker ran its `finally` blocks.

## Serve the same protocol inside the Worker

This extension sketch assumes an application-owned `MediaProtocol` and `convert()` function. Use the complete report
pair above when learning only the request/result path.

```ts
await using server = worker.serve({
  protocol: MediaProtocol,
  async run(request, ctx, control) {
    await control.checkpoint();
    return convert(request, ctx);
  },
});

await server.closed;
```

The parent and Worker share the same protocol definition. Cancellation travels to the Worker as a control message; the
utility does not pretend an `AbortSignal` itself is transferable.

## Cancellation and progress

The request Context decides when to cancel. The parent sends the Worker a copy of the Context values it can
serialize. It sends later control messages instead of sharing an `AbortSignal`:

```ts
await using requestCtx = context.child(ctx, { id: 'thumbnail-42' });

const pending = handle.request(requestCtx, { assetId: '42' }, {
  id: 'thumbnail-42',
});

context.cancel(requestCtx, new Error('caller stopped waiting'));
// Cooperative acknowledgement rejects with ContextCancelledError; forced
// retirement uses
// WorkerStoppedError. Each retains the cancellation cause, rather than throwing
// this Error unchanged.
await pending;
```

If the protocol declares notices, the Worker can report progress with `control.notify(...)`. Use these updates
to show progress. Wait for the checked reply or declared failure to learn how the request ended.

## Runtime-specific opening

`worker.open()` constructs a standard module Worker unless the caller supplies `create`. `@okikio/runtime/deno/worker`
wraps the same generic opener and adds Deno's Worker permission option during construction. Request correlation,
validation, lifecycle, and shutdown still remain in `@okikio/worker/thread`.

`handle.stop()` asks the Worker server to stop cooperatively. If the Worker does not acknowledge shutdown before
`shutdownMs`, the generic owner terminates the raw Worker. Disposing the handle follows the same path, so explicit stop
and resource cleanup remain coordinated.

## Replies and protocol failures

Worker-side implementations use `reply()` to create a correlated response for the current request instead of
hand-assembling protocol envelopes. Expected host-side failures are:

- `WorkerProtocolError` for malformed or mismatched protocol messages.
- `WorkerFailureError` for a declared remote failure response.
- `WorkerFaultError` for an unexpected remote fault.
- `WorkerStoppedError` when the owned Worker terminates before a pending request settles.

## Unexpected faults

If the Worker throws an unexpected value, `@okikio/result/fault` turns it into a report before sending the reply.
It limits how much it reads, detects circular references, and avoids calling getters on diagnostic fields.
Expected failures still go through `@okikio/result/failure` and use a separate reply type.

Read the [public source](../../packages/worker/thread/mod.ts) for the complete exported contracts and field descriptions.

## Decide which bookkeeping to keep in your application

| Convenience         | Manual equivalent                                                                                                                                   | Concrete value                    |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| `worker.protocol()` | define request/response/notice/call schemas and message discriminants yourself                                                                      | one typed cloneable wire contract |
| `worker.open()`     | create correlation maps, post messages, transfer values, link cancellation, validate replies, surface failures/faults, and stop the Worker manually | one owned Worker client lifetime  |
| `worker.serve()`    | install message listeners, validate requests, execute handlers, encode expected failures/faults, and reply with correlation IDs                     | one server-side protocol loop     |

The same behavior can be built with Worker.postMessage(), correlation IDs, a pending-request Map, and explicit
termination/error cleanup.

The utility standardizes that protocol and its cancellation/result behavior without owning scheduling or durable
attempts.
