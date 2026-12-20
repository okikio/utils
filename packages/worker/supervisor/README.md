# Restart a worker with its dependents

An import has a normalizer and a writer. The writer borrows the current
normalizer's state. If the normalizer crashes, let the tree stop the writer
before starting both again. The writer can then start with a fresh normalizer.

`@okikio/worker/supervisor/tree` owns child startup and shutdown order.
`@okikio/worker/local` runs a typed request in the current event loop, with one
active request per worker. Choose it for small cooperative work. Use the
existing thread runtime adapters or process supervisor for native isolation.

## Run a coordinated restart

After preparing the workspace, save the example as `import.ts` and run
`mise exec -- deno run import.ts`. It uses no database, thread, or subprocess.

```ts runnable=import.ts
import * as context from '@okikio/context';
import * as local from '@okikio/worker/local';
import * as tree from '@okikio/worker/supervisor/tree';

await using ctx = context.create({ id: 'import' });
let normalizer!: local.Worker<string, string>;
let writer!: local.Worker<string, string>;
await using branch = tree.create(ctx, [
  {
    id: 'normalizer',
    start() {
      console.log('start normalizer');
      normalizer = local.start(ctx, (_request, value: string) => {
        if (value.length === 0) throw new Error('missing input');
        return value.trim();
      });
      return normalizer;
    },
  },
  {
    id: 'writer',
    start() {
      console.log('start writer');
      const current = normalizer;
      writer = local.start(ctx, async (request, value: string) => {
        const text = await current.request(request, value);
        return 'saved ' + text;
      });
      return writer;
    },
  },
], { strategy: 'rest_for_one' });

await branch.ready;
console.log(await writer.request(ctx, ' Ada '));
const recovered = Promise.withResolvers<void>();
using _observe = branch.events.subscribe((phase) => {
  if (phase === 'ready') recovered.resolve();
});
try {
  await normalizer.request(ctx, '');
} catch {
  console.log('rejected empty input');
}
await recovered.promise;
console.log(await writer.request(ctx, ' Lin '));
```

```text output
start normalizer
start writer
saved Ada
rejected empty input
start normalizer
start writer
saved Lin
```

## Run one lightweight worker

For small cooperative work, start a local worker without a tree. Each request
gets its own context and cleanup scope. Save this as `normalize.ts` and run
`mise exec -- deno run normalize.ts`.

```ts runnable=normalize.ts
import * as context from '@okikio/context';
import * as local from '@okikio/worker/local';

await using app = context.create({ id: 'normalize' });
await using worker = local.start(app, (request, value: string) => {
  request.defer(() => console.log('released request'));
  return value.trim();
});
console.log(await worker.request(app, ' Ada '));
```

```text output
released request
Ada
```

## Choose what restarts

| Strategy | After a child exits |
| --- | --- |
| `one_for_one` | Restart the failed child. Use this for siblings that can run independently. |
| `rest_for_one` | Stop the failed child and the siblings declared after it. Start them again in declaration order. |
| `one_for_all` | Stop and restart the entire branch. Use this when every child shares the same generation of resources. |

Shutdown joins children in reverse declaration order. In a nested tree, the
parent can restart an exhausted child branch after its cleanup. It treats a
failed cleanup as terminal and joins the other children. Use `closed` for the
outcome and `events` to observe progress. `ready` refers to the first startup.
The tree counts coordinated recovery rounds in a sliding window.

The factory signal controls startup. Return a new child only when ownership can
transfer to the tree. If the next child needs protocol readiness, complete the
handshake before returning the child. If startup throws, release acquired work first. Each
child's `stop()` joins its cleanup. A cooperative local handler must observe its
request context signal and return before its worker can finish stopping. The
worker refuses overlapping requests. Use a pool for independent callers and
durable Workflows or Durable Actors when accepted work must survive process loss.
A restart never repeats a previous request.

## Measure overhead

Run `mise exec -- node packages/worker/supervisor/tree.bench.ts` from the root.
The Mitata workload measures startup and shutdown with 1, 16, and 64 local
workers, then includes an intentional handler failure and a verified replacement.
The manual lifecycle comparison exercises the same local workers without a tree.
Native startup, peak worker memory, and production request latency require
separate measurements.
