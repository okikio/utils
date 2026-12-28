# Capability

Saving a note may need a shared store, an account permission check, and an announcement for an audit trail.
Capability lets the application supply those three pieces without putting database, permission, or delivery setup
inside the save function. Context supplies cancellation and cleanup for the operation.

## Install

Use native JSR imports in Deno or use the JSR CLI in an npm-compatible project. If you install from npm directly,
configure the [JSR compatibility registry](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for packages that depend on other JSR libraries.

```sh
deno add jsr:@okikio/capability    # Deno
npx jsr add @okikio/capability     # JSR in an npm-compatible project
npm install @okikio/capability     # npm registry
```

Import the package as `@okikio/capability` after installing it. Select an adapter that your runtime provides when an
example uses host-specific APIs. [Run an example in your own project](https://github.com/okikio/utils/blob/main/docs/05-runtime.md#run-a-portable-example-in-your-own-project).

Use a focused import when you need just one of these pieces. Use `scope` to supply several of them together. Use
[Task](https://github.com/okikio/utils/blob/main/packages/task/README.md) when a caller also needs controls such as Pause or Cancel and a way to await the final result.

## Save a note with explicit dependencies

The note has three separate concerns. A **resource** lends the Map that stores it. A **requirement** asks whether this account may save. An **effect** announces that the save happened and waits for a recipient. Definitions describe these concerns; live bindings supply the Map, evaluator and recipient. None of them performs a save simply by being declared.

Follow the note through the example: the application checks whether this save is allowed, borrows the store to save
the note, and only then tells the recipient. The store is an in-memory Map. The resource collection owns its cleanup
and the operation only borrows it.

A **scope** here is a view of the same operation lifetime with selected dependencies, rules and recipients attached.
It is not a new thread or a background service. The `ctx` variable carries that view through ordinary function calls.
`await` waits for each asynchronous operation, and `await using` closes the owned collection and Context when the block
ends. Borrowed views do not close those owners independently.

After installing the package, save this example as `save-note.ts` and run `deno run save-note.ts`.
For the JSR installation, also run `deno add jsr:@okikio/context jsr:@okikio/schema`.

```ts runnable=save-note.ts
import * as context from '@okikio/context';
import * as capability from '@okikio/capability';
import * as effect from '@okikio/capability/effect';
import * as requirement from '@okikio/capability/requirement';
import * as resource from '@okikio/capability/resource';
import * as schema from '@okikio/schema';

const Store = resource.define<Map<string, string>>({
  id: 'notes',
  description: 'Saved notes.',
});
const CanSave = requirement.define({
  family: 'notes',
  action: 'save',
  definition: Store,
});
const Saved = effect.define({
  id: 'note.saved',
  value: schema.object({ id: schema.string() }),
});

// The host supplies the concrete store and its cleanup.
const live = resource.handler(Store, ({ ctx }) => {
  const notes = new Map<string, string>();
  ctx.defer(() => notes.clear());
  return notes;
});

await using owner = context.create({ id: 'save-note' });
await using clients = await resource.open(live, { ctx: owner });

// A request supplies the account. Only a successful check allows this write.
const account = { canWrite: true };
const allowWrite = requirement.handler(CanSave, () => account.canWrite);
const requirements = requirement.handlers(allowWrite);

const accepted: string[] = [];
const remember = effect.handler(Saved, (_ctx, occurrence) => {
  accepted.push(occurrence.key);
});
const effects = effect.handlers(remember);

const resources = { collection: clients.collection, allowed: [Store] };
const ctx = capability.scope(owner, { resources, requirements, effects });

// Check permission before changing the store. Declaring a requirement alone
// does not enforce it.
await ctx.check(CanSave);

// First use creates the lazy Map; the collection retains ownership.
const store = await ctx.get(Store);
store.set('note-1', 'Remember the photo');

// This receiver records an occurrence in memory; it does not make the preceding
// write durable.
await ctx.emit(Saved, { id: 'note-1' }, { key: 'save:note-1' });
console.log(store.get('note-1'));
console.log(accepted.join(','));
```

```text output
Remember the photo
save:note-1
```

## Use just one part

Start with one rule, then add a recipient only to the path that writes.
The original reader stays unchanged.

```ts
const reader = requirement.add(owner, allowWrite);
await reader.check(CanSave);

const writer = effect.add(reader, remember);
await writer.emit(Saved, { id: 'note-2' }, { key: 'save:note-2' });
```

Add another effect with `effect.add(writer, notify)` or pass both handlers to
`effect.add(reader, remember, notify)`. You can also spread arrays of handlers
from different modules. Duplicate bindings throw before any callback runs.
Choose one parent so cancellation and cleanup still belong to one operation.
Never copy fields between live contexts. Pass the handlers you want to share.

Build handlers once per owner of their captured data. A handler that closes over
an account belongs to that request. Reuse the definitions across requests.
For several rules or effects, pass the handlers together to `requirement.handlers`
or `effect.handlers`. Supplying a new set replaces the old one. A new
`capability.scope` grants no resource access unless you pass an allowlist.

`scope` returns immediately and acquires nothing. `get` checks the allowlist and the resource's use requirements, then
borrows its lazily acquired value. `ctx.check` evaluates the explicit save rule. `ctx.emit` waits for the
supplied recipient to accept the validated occurrence. These are distinct actions: constructing a scope does not apply
rules, save data, or accept an effect.

The order is intentional: apply the save rule, borrow the store, write the note, then wait for the announcement
recipient. A rejected rule prevents the write. A failed announcement happens after the write and cannot undo it.
This is why the two success lines describe different facts rather than one atomic commit.

The Map write and effect acceptance are two operations. If they must commit atomically, the application needs a
transactional store/outbox. An effect key permits deduplication by a recipient; it cannot make arbitrary work exactly
once. The example's array recipient is process-local acceptance, not durable delivery.

## Adopt only what your caller needs

| Import                           | Useful on its own                                            | Composition                                                                           |
| -------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| `@okikio/capability/resource`    | Share one lazy client under an explicit owner                | `scope(...).get(Definition)` lends an allowed client to ordinary work.                |
| `@okikio/capability/requirement` | Declare, inspect, and activate application rules             | Resource use, Task, Activity, and Service can call the same interpreter.              |
| `@okikio/capability/effect`      | Prepare a schema-checked occurrence without sending it       | A recipient accepts required consequences; optional diagnostics use telemetry.        |
| `@okikio/capability/resilience`  | Inspect retry policy or repeat a safely classified operation | `attempt` uses a supplied signal and clock; `poll` owns repeated idle polling.        |
| `@okikio/capability/execution`   | Compose `scope` and import its shared types                  | Task and Activity use the same scope construction, keeping their own execution rules. |

The root exports these four families, `scope`, and the direct `attempt` operation. Focused imports have the same
contracts and need no application-wide runtime.

## Retry an ordinary read

The operation returns its own value. A classifier explicitly admits only the known temporary failure; the policy and
clock control the intervening wait. A real Fetch call must receive the supplied signal itself.

Save this complete variation as `retry-read.ts` and run `mise exec -- deno run retry-read.ts` after the same checkout setup.

```ts runnable=retry-read.ts
import { attempt, resilience } from '@okikio/capability';

const temporary = new Error('Temporary read failure.');
let calls = 0;
const value = await attempt(() => {
  calls++;
  if (calls === 1) throw temporary;
  return 'Report ready';
}, {
  signal: new AbortController().signal,
  policy: resilience.retry({
    maximumAttempts: 2,
    initialDelay: { milliseconds: 1 },
    jitter: false,
  }),
  isRetryable: (error) => error === temporary,
});
console.log(value, calls);
```

```text output
Report ready 2
```

## Keep ownership and authority explicit

A scope borrows its base signal, clock, cleanup operations, resource collection, and effect recipient. It preserves the
base's typed custom fields. Registering cleanup through an owned view registers it with the same owner. It creates no
second cleanup stack. Closing a task closes the task lifetime, not a borrowed collection.

Resource access requires an explicit `collection` and `allowed` definition input. Re-scoping without resources gives an
empty resolver even if the source had broader access. Omitted requirement/effect options preserve their existing view;
supplied options replace those configurations. A plain context starts with rejection for unknown requirements and no
allowed effects. `scope` itself does not grant permission or activate a rule.

Read the [Resource](./resource/README.md), [Requirement](./requirement/README.md), [Effect](./effect/README.md), and
[Resilience](./resilience/README.md) guides. [execution.ts](./execution.ts) documents scope types and the shared
`ExecutionContext`; Task adds pause/checkpoint behavior and Activity adds validated attempts.

## Give a report its dependencies and policy

A report needs a database client, permission to read records, and a recipient for its completion fact. Resources supply
the client; requirements express permission; effects name the accepted fact.

Start with ordinary parameters. Add a resource collection for lazy owned dependencies, a requirement checker for policy,
and an effect recipient for an explicit handoff.

An observation does not prove delivery. Retrying a write requires application repeat-safety; neither a resource scope
nor an effect declaration supplies it.

## Choose an entry point

Use the table to find a focused import for the job you need. Contract links open the exact public source, including its
options and types.

| Import                                      | Use it to                                                                           | Exact contract                          |
| ------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------- |
| `@okikio/capability/effect`                 | Validate an occurrence and await acceptance by its declared recipient.              | [Contract](./effect/mod.ts)             |
| `@okikio/capability/effect/types`           | Import public types for this capability; this entry does not start work.            | [Contract](./effect/types.ts)           |
| `@okikio/capability/effect/export` | Export the envelope, meter reading and session contracts for other languages. | [Contract](./effect/export.ts) |
| `@okikio/capability/effect/observe`         | Observe accepted occurrences; subscriptions do not own delivery or the work result. | [Contract](./effect/observe.ts)         |
| `@okikio/capability/effect/meter`           | Record validated usage facts through an effect recipient.                           | [Contract](./effect/meter/mod.ts)       |
| `@okikio/capability/effect/meter/types`     | Import public types for this capability; this entry does not start work.            | [Contract](./effect/meter/types.ts)     |
| `@okikio/capability/effect/meter/schema`    | Validate meter values and expose their JSON Schema representation.                  | [Contract](./effect/meter/schema.ts)    |
| `@okikio/capability/effect/meter/standard`  | Record standard CPU, memory, I/O, network, wall and queue-wait usage.               | [Contract](./effect/meter/standard.ts)  |
| `@okikio/capability/requirement`            | Interpret declared requirements through an explicit checker.                        | [Contract](./requirement/mod.ts)        |
| `@okikio/capability/requirement/types`      | Import public types for this capability; this entry does not start work.            | [Contract](./requirement/types.ts)      |
| `@okikio/capability/requirement/definition` | Declare requirements without loading their execution owner.                         | [Contract](./requirement/definition.ts) |
| `@okikio/capability/resilience`             | Choose retry, polling, timeout, and admission policy.                               | [Contract](./resilience/mod.ts)         |
| `@okikio/capability/resilience/types`       | Import public types for this capability; this entry does not start work.            | [Contract](./resilience/types.ts)       |
| `@okikio/capability/resilience/poll`        | Poll for available work with explicit limits and failure classification.            | [Contract](./resilience/poll.ts)        |
| `@okikio/capability/resource`               | Create dependencies lazily, borrow declared access, and dispose owned instances.    | [Contract](./resource/mod.ts)           |
| `@okikio/capability/resource/types`         | Import public types for this capability; this entry does not start work.            | [Contract](./resource/types.ts)         |
| `@okikio/capability/resource/session` | Keep a stateful resource on its owner and lend references with bounded lifetime. | [Contract](./resource/session/mod.ts) |
| `@okikio/capability/execution`              | Attach borrowed capabilities to a caller-owned execution lifetime.                  | [Contract](./execution.ts)              |
| `@okikio/capability`                        | Use the package entry shown in the complete examples above.                         | [Contract](./mod.ts)                    |
| `@okikio/capability/resilience/attempt`     | Retry an ordinary operation under an explicit safety classifier and time budget.    | [Contract](./resilience/attempt.ts)     |
| `@okikio/capability/types` | Import public types for this capability; this entry does not start work. | [Contract](./types.ts) |

Resource owners can inspect lifetime categories without acquiring a value:

```ts
const report = resource.inspect(collection, { maximumResources: 20 });
console.log(report.state, report.configured, report.capped, report.resources);
```

`document(implementations)` remains the static definition/dependency description. `inspect` reads only a collection
created by this module. It returns a bounded prefix in implementation order with configured, acquiring, ready, releasing
or closed categories. The configured count covers the full graph; `capped` means later entries were omitted. Zero
returns counts without entries. No resource value, environment field, credential, provider exception or permission
target enters this report, and inspecting does not parse environment or check policy. Definition IDs are authored
diagnostic metadata and still need an appropriate access policy. Failed acquisitions return to configured so a later
explicit use can retry. Inspection keeps no failure history. Disposing remains observable until all cleanup attempts
settle; disposed includes disposal that rejected. Inspecting never grants the ability to borrow or write a resource.
Borrowed scoped resolvers do not carry this diagnostic capability.

## Explain requirement activation and claimed enforcement

```ts
import * as context from '@okikio/context';
import * as requirement from '@okikio/capability/requirement';
await using owner = context.create({ id: 'deployment-evidence' });
const needed = requirement.define({
  family: 'feature',
  action: 'require',
  definition: { kind: 'feature', id: 'export' },
});
console.log(
  await requirement.explain(owner, [needed], {
    mode: 'inspect',
    maximumRequirements: 1,
  }),
);
```

Inspect mode reads configuration only and invokes no interpreter. An absent family is `unsupported`, or `ignored` when
the scope explicitly selects that permissive policy. A family interpreter covers the whole family. With `requirement.handlers`,
every requested declaration needs its own handler. A missing one reports `unsupported` even when another
action in the family has a handler. `configured` means a check is available. Only running it can give an answer.
Pass a flat array so the entry limit applies before any checks run.

`mode: 'apply'` deliberately activates real requirements through the ordinary application path. It can have side
effects. Each family receives one deduplicated batch, and the first rejection stops later families, reported as
`unreached`. A false decision reports `denied`. Other exceptions report `fault` by default.
Supply `denied(error, family)` to override how the report recognizes denials. Reports contain public requirement identities and outcomes, excluding raw evaluator
errors, targets and runtime objects. Cancellation and classifier defects still throw. `allowed` means this activation
completed; it is not a reusable access grant.

`resilience.inspect(declarations, enforcementOwners, limits)` validates the existing flat policy declarations, including
operation safety, then compares each policy with explicit `{ type, owner, id }` deployment claims. Outcomes distinguish
missing, competing, wrong-boundary and matching claims. `claimed` is metadata only: the service still needs host
integration proof. The report includes public owner IDs and stable validation codes. It creates no runtime, timer or
retry loop; existing attempt/poll remain the concrete execution owners.

## Record a bounded meter batch

`@okikio/capability/effect/meter` exports `recordBatch(ctx, definition, readings,
{ maximumItems, maximumBytes })`. Each
reading supplies `key`, `value`, and an explicit matching `unit` when the definition has one; attributes are optional.
The function validates every reading and counts encoded effect-envelope UTF-8 bytes before contacting the sink. Encoding
allocations happen before the byte check, so this is a wire budget, not a heap quota.

The emitter sends readings one at a time, in the order you supplied, even if two readings share a key. If it rejects a
reading, the result tells you its index, the original error, and which earlier readings it accepted. It sends none
of the later readings. If an initial check fails, it throws before sending anything.

A failure does not undo earlier deliveries. The destination decides what to do with repeated keys and conflicting
values. If you retry the remaining readings, keep their original keys. This call does not retry for you, group the
writes in a transaction, or enforce a quota.

Save this complete variation as `meter-batch.ts` and run `mise exec -- deno run meter-batch.ts` after the same checkout setup.

```ts runnable=meter-batch.ts
import * as context from '@okikio/context';
import * as effect from '@okikio/capability/effect';
import * as meter from '@okikio/capability/effect/meter';
await using owner = context.create({ id: 'meter-batch' });
const Bytes = meter.define({ id: 'bytes', unit: 'byte' });
const accepted: string[] = [];
const ctx = effect.scope(owner, {
  effects: [meter.effect(Bytes)],
  emitter: {
    async emit(_ctx, occurrence) {
      accepted.push(occurrence.key);
    },
  },
});
const result = await meter.recordBatch(ctx, Bytes, [
  { key: 'asset:one', value: 128, unit: 'byte' },
  { key: 'asset:two', value: 256, unit: 'byte' },
], { maximumItems: 2, maximumBytes: 1024 });
console.log(result.status, result.accepted.length);
console.log(accepted.join(','));
```

```text output
accepted 2
asset:one,asset:two
```

## Measure acquisition and enforcement costs

The focused benchmarks measure resource acquire/use/dispose, effect acceptance, requirements and resilience evidence and
live inspection of 10–1,000 configured resources without acquiring them. The benchmark compares against explicit value
cleanup, direct sink and enforcement without reports. Provider I/O and durable delivery are excluded.

From the repository root, run the package's tests before you collect timings:

```sh
deno task --cwd=packages/capability test
deno task --cwd=packages/capability bench
```

These commands use package-owned fixtures and development dependencies. The
[benchmark protocol](https://github.com/okikio/utils/blob/main/docs/benchmarks/01-running.md#choose-a-comparison-that-answers-the-question) explains fair
comparisons, raw report collection and the limits of local measurements.

## Borrow a stateful resource across activities

Use [`@okikio/capability/resource/session`](./resource/session/mod.ts) for bounded owner-local resources referenced across activities. The [session guide](https://github.com/okikio/utils/blob/main/docs/workflows/18-sessions.md) gives a complete example, exclusive/shared borrowing rules, durable PostgreSQL authority, expiry and explicit replacement. Values remain on their physical owner; saved references do not preserve a dead resource.

## Collect and report measured usage

| Import | Operation |
| --- | --- |
| `@okikio/capability/attribute` | [Define and check reusable metadata](attribute/README.md), such as the browser used for a download. |
| `@okikio/capability/attribute/types` | Read the checked values and diagnostics in a typed recipient. |
| `@okikio/capability/aggregation` | [Calculate totals and grouped reports](aggregation/README.md) over selected observations. |
| `@okikio/capability/aggregation/types` | Give a report renderer typed groups, coverage counts, and calculation results. |

The [Report Measured Usage skill](skills/report-measured-usage/SKILL.md) walks through receipt ownership and incomplete attributes.

Use `@okikio/capability/effect/meter/archive` to [save the definition beside a reading](effect/meter/archive/README.md) before the application changes its metadata policy.
