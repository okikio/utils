# `@okikio/activity`

An activity is one named job that accepts an input and returns a checked result. For example, a photo application can
have jobs to read a photo's dimensions, create its preview, and save its description. Each job does one useful piece of
work. The application decides how to connect those pieces.

## Install

Use native JSR imports in Deno or use the JSR CLI in an npm-compatible project. If you install from npm directly,
configure the [JSR compatibility registry](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for packages that depend on other JSR libraries.

```sh
deno add jsr:@okikio/activity    # Deno
npx jsr add @okikio/activity     # JSR in an npm-compatible project
npm install @okikio/activity     # npm registry
```

Import the package as `@okikio/activity` after installing it. Select an adapter that your runtime provides when an
example uses host-specific APIs. [Run an example in your own project](https://github.com/okikio/utils/blob/main/docs/05-runtime.md#run-a-portable-example-in-your-own-project).

A request handler can save a title with a regular function. Keep that call if the handler is its only caller.
When a request handler and a background worker both need to save titles, an activity gives them one contract:
what input is accepted, what result comes back, which dependencies are available, and what should stop when the
caller cancels. Declare those rules once, then attach the function that saves the title.

An activity definition is a description. Its implementation is a function. A queued job requests that activity for one
input. An attempt is one invocation of its implementation. Neither `define()` nor `handler()` runs the work. Use
`activity.invoke()` for a local call or `client.submit()` for saved background work with an explicit store and policy. The
[background-work guide](https://github.com/okikio/utils/blob/main/docs/workflows/01-basics.md) explains that service-to-worker path.

A `local.create` provider can run handlers without a resource collection.
For a job that needs a client, pass `resources: clients.collection` after
opening the bindings with `resource.open`. Keep that collection alive until
the provider finishes its last call.

The same title-saving function can run in either setting. The application still chooses whether to use a queue,
starts any background worker, and makes the save safe to repeat if a failed attempt can run again.

## Save a photo title with a supplied store

For one local call, pass the live binding to `activity.invoke`. To queue it, submit the
definition and install the handler in the worker. Use the returned reference to check the job
across attempts.

Save a submitted title, then reject a blank submission before it reaches the store. The store is an in-memory array, so
it needs no account, network, database or credentials. The result is a receipt: the saved ID plus the normalized label.

The business operation is still an ordinary function: trim the submitted title, uppercase it, then
`await store.save(label)`. The declaration adds input/result checks around that call. Nothing is saved until
`activity.invoke()` invokes the implementation.

`Store` describes the dependency, `StoreLive` supplies it, and `stores` owns the acquired instance. Each call creates
its own cancellation and cleanup lifetime. The activity borrows the store through `ctx.get(Store)` and must not close
it itself. Placement defaults to the current process; no worker, queue or saved job is created.

From the repository root, run `mise run prepare` once. Save the complete block as the named `.ts` file and run
`mise exec -- deno run save-title.ts`. These examples use workspace imports; they need no published package or network service.

Use `activity.define` to name a job and its input and result. Bind its callback
with `activity.handler(definition, run)` in the worker. `activity.invoke` runs it
locally and waits for the result. To save it for a worker, submit the definition
through a workflow client. Existing `activity.implement(definition, { run })`
calls still work.

```ts runnable=save-title.ts
import * as activity from '@okikio/activity';
import * as resource from '@okikio/capability/resource';
import { SchemaValidationError } from '@okikio/schema';
import * as schema from '@okikio/schema';

const InputSchema = schema.object({ title: schema.string({ pattern: /\S/ }) });
const ReceiptSchema = schema.object({
  id: schema.string(),
  label: schema.string(),
});

// Describe the dependency first; the implementation below decides where its
// values live.
const Store = resource.define<{ save(label: string): Promise<string> }>({
  id: 'photo.store',
  description: 'Save a photo label and return its ID.',
});

const labels: string[] = [];
// Supply a local demo store. The declaration above describes the resource; this
// implementation creates it.
const StoreLive = resource.handler(Store, () => ({
  /** Keep demo data in memory; this method does not persist across process loss. */
  async save(label) {
    labels.push(label);
    return `asset-${labels.length}`;
  },
}));

const SaveTitle = activity.define({
  id: 'photo.save-title',
  version: '1',
  input: InputSchema,
  result: ReceiptSchema,
  resources: [Store],
});

// Bind behavior to the checked activity definition before running an attempt.
const SaveTitleLive = activity.handler(SaveTitle, async (ctx) => {
  const store = await ctx.get(Store);
  const label = ctx.input.title.trim().toUpperCase();
  return { id: await store.save(label), label };
});

// Share one lazily opened store across both calls; this scope owns its cleanup.
await using stores = await resource.open(StoreLive);
const receipt = await activity.invoke(SaveTitleLive, { title: 'Summer trip' }, {
  resources: stores.collection,
});
console.log(receipt.id, receipt.label);

// Check the rejected path too: validation must keep a blank title out of the
// store.
try {
  await activity.invoke(SaveTitleLive, { title: '   ' }, {
    resources: stores.collection,
  });
} catch (error) {
  if (!(error instanceof SchemaValidationError)) throw error;
  console.log('Empty title rejected');
}
console.log('Saved labels:', labels.join(','));
```

```text output
asset-1 SUMMER TRIP
Empty title rejected
Saved labels: SUMMER TRIP
```

The first line is the checked receipt. The next two lines show that whitespace-only input is rejected and the store
still contains only the accepted title. `invoke()` returns `Promise<{ id: string; label: string }>` for this definition.
The definition's `resources: [Store]` lets the implementation ask for that store through `ctx.get(Store)`. Changing the
store implementation can change where the label is saved without changing the activity's input or result contract. The
activity borrows the store; the `stores` collection closes its acquired resources.

For a single call, pass `{ resources: StoreLive }` instead. The call opens that binding lazily and closes its value
before returning. Keep `resource.open(StoreLive)` when several calls should reuse one connection or client. Supply
`{ ctx: requestContext }` when an HTTP request's cancellation should also stop the call; the call borrows that Context
and never closes it. These options change ownership, not the input and result checks.

| You need to | Use | Who owns execution details |
| --- | --- | --- |
| Await one checked call in this process | `activity.invoke(implementation, input, options?)` | The call creates its own attempt identity and cleanup lifetime. |
| Run an attempt already admitted by a scheduler | `activity.run(options)` | The scheduler supplies job ID, attempt number, engine and borrowed resources. |
| Describe work for a workflow to schedule | `activity.request(definition, input)` | The workflow scheduler owns when and where it runs; creating the request starts no work. |

Omitting placement selects `engine.local`, the exported identity for this process. A definition with explicit placement
keeps that restriction: a local call rejects if its engine is not allowed. Passing an engine to `invoke()` identifies this
host; it does not launch or contact that engine. Remote execution belongs to the provider and workflow paths below.

Try changing the input title to `Family visit`. Both output labels become `FAMILY VISIT`. An empty title fails the input
schema before the save function runs. This array is a teaching store, not durable storage, and repeating the call adds
another entry. A real save operation needs its own duplicate-write policy.

## Reuse the same job contract in another caller

A photo preview and an invoice calculation can share the same checked-call model. Define each input and result
separately; implementations supply the business work.

Use a normal function for one local transformation. Add Workflow when accepted work must be scheduled or resumed, and
select an engine only when placement matters.

The activity result is authoritative. Progress and effects have separate recipients; an engine choice alone does not
make a job durable.

## Choose an entry point

Use the table to find a focused import for the job you need. Contract links open the exact public source, including its
options and types.

| Import                     | Use it to                                                                | Exact contract           |
| -------------------------- | ------------------------------------------------------------------------ | ------------------------ |
| `@okikio/activity`         | Use the package entry shown in the complete examples above.              | [Contract](./mod.ts)     |
| `@okikio/activity/engine`  | Declare execution targets and select placement without starting a host.  | [Contract](./engine.ts)  |
| `@okikio/activity/http` | Call an authenticated HTTP activity service; the application owns its listener and durable claims. | [Contract](./http/mod.ts), [guide](https://github.com/okikio/utils/blob/main/docs/activity/http.md) |
| `@okikio/activity/http/duplex` | Let a remote activity call its original authorities through paired HTTP requests; sessions are temporary. | [Contract](./http/duplex.ts), [guide](https://github.com/okikio/utils/blob/main/docs/activity/duplex.md) |
| `@okikio/activity/local`   | Bind activity implementations to the process-local engine.               | [Contract](./local.ts)   |
| `@okikio/activity/process` | Run activities in an owned pool of child processes.                      | [Contract](./process.ts) |
| `@okikio/activity/selection` | Validate physical host references and recognize busy/lost selection. | [Contract](./selection.ts) |
| `@okikio/activity/types`   | Import public types for this capability; this entry does not start work. | [Contract](./types.ts)   |
| `@okikio/activity/worker`  | Run activities in an owned pool of Web Workers.                          | [Contract](./worker.ts)  |

## Inspect placement before reserving work

`engine.inspect(activity, hosts, { maximumHosts: 1000, now: Date.now() })` reports each registration's eligibility and
the first authored engine with a current eligible host. Supply registration ID, stable host ID, engine ID, supported
activity ID/version pairs, capacity and active counts. Optional expiry, closed/draining flags and affinity facts reject
candidates in that order. A full host rejects before the activity match; an expired preferred host allows the next
authored fallback. Excess hosts reject rather than returning a misleading selection from a truncated list. The report
contains identities and reasons, without copying credentials or calling a provider. It shares the in-memory dispatch
constraints; dispatch still owns the later atomic claim. Refresh stale snapshots before presenting diagnostics. Nothing
in the report grants capacity, permissions or a reusable claim. Activity payload schemas remain the provider boundary's
responsibility.

For queued work, inspecting a host and claiming its capacity are separate steps. Another caller can take the slot
between them. The dispatch store must make the claim; a displayed eligibility report cannot reserve it.

```mermaid
flowchart TD
    I[Inspect current host facts] --> C[Dispatch tries atomic claim]
    C -->|Busy or stale| S[Select again or wait]
    C -->|Claimed| R[Provider runs attempt]
    R --> J[Join attempt cleanup]
    J --> E[Record outcome or retire lost host]
```

This is the hosted scheduling path, not an extra requirement for the local `invoke()` example. See
[physical hosts](https://github.com/okikio/utils/blob/main/docs/workflows/19-hosts.md) for the registration, claim and retirement owners.

Before sending an attempt to a Worker or child process, Activity checks that both sides speak
`okikio.activity.attempt` version 1. Both sides must support cleanup and calls back to the caller. Upgrade the host and
provider together: an older or incompatible host fails this check. The check does not verify a remote host's identity.

For a child process, set matching message size limits on both ends. Count the bytes that identify and wrap the message
as well as the job input. The native tests check failures, lease renewal, and cancellation before a job starts on all
three providers. If you cancel, a remote pool may reject with the original Context reason. Local execution can
return a cancelled outcome instead.
Neither form publishes late success. Cancellation is clean only when work stopped for the Context's cancellation
reason and all owned cleanup finished. An unrelated error or a failed `ctx.defer()` disposer while stopping is not
clean cancellation. Worker and process providers report `lost` with the transport fault diagnostics and retire that
physical host; reconcile the attempt before choosing whether to retry. A request to stop does not prove that an
external write was rolled back. The host lease remains reserved until the cleanup receipt or host retirement joins.
Dispatch accepts the final result only if the attempt still holds the current claim.

## Measure attempts and host selection

The [real-host cancellation benchmark](https://github.com/okikio/utils/blob/main/bench/activity/cleanup.bench.ts) measures the stop request through the
joined cleanup receipt. It starts actual `node:worker_threads` hosts and child processes; Deno and Bun runs use their
Node compatibility APIs. `--check` runs independent receipt and lease-release oracles without collecting timings.
Clean cancellation reuses its host. A disposer failure retires the host, so those trials include replacement startup
and must not be compared as equivalent work. Timings do not establish leak freedom or a shutdown latency guarantee.

The attempt benchmark compares `run()` and `invoke()` with direct arithmetic under the same input/result number
validation. The direct path omits attempt identity and cleanup ownership. A separate placement benchmark compares
`engine.inspect()` across 10–1,000 hosts with a selection-only scan of the same fixture, where earlier hosts are full
and the last matching host is free. That scan omits diagnostic report construction and does not cover every production
eligibility rule. Provider startup and remote execution remain root scenarios.

From the repository root, run the package's tests before you collect timings:

```sh
pnpm --filter ./packages/activity --fail-if-no-match run test
pnpm --filter ./packages/activity --fail-if-no-match run bench
```

These commands use package-owned fixtures and development dependencies. The
[benchmark protocol](https://github.com/okikio/utils/blob/main/docs/benchmarks/01-running.md#choose-a-comparison-that-answers-the-question) explains fair
comparisons, raw report collection and the limits of local measurements.

## Send short attempts to an HTTP service

Use the optional [authenticated HTTP adapter](https://github.com/okikio/utils/blob/main/docs/activity/http.md) to connect an existing Fetch service to an activity engine.
The application owns authentication, authorization, listener lifetime and durable claim recovery. The unary transport
does not forward Scheduler heartbeat, permission or effect calls; the receiving host supplies those authorities.
The optional [duplex HTTP adapter](https://github.com/okikio/utils/blob/main/docs/activity/duplex.md) forwards those calls to the original caller through authenticated paired requests.

## Select a host inside a provider

Worker and process providers expose `hosts()` for live references and
`retire(reference)` for joined graceful removal. Import `{ placement }` from `@okikio/workflow`.
Use `placement.host(executor, reference)` to select one pool entry in memory
or saved work; busy/lost selection never falls back to another host. Activities
can return `ctx.physicalHost` with their result for later work.
See the [complete physical-host example](https://github.com/okikio/utils/blob/main/docs/workflows/19-hosts.md) for
identity, bounded admission, errors and resource-session ownership.

## Read further

The [Activity guide](https://github.com/okikio/utils/blob/main/docs/activity/README.md) explains the model, manual
alternatives, and composition.
