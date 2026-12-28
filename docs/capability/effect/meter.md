# Record how many bytes a download used

[Record usage when its attributes are incomplete](observations.md).

A download accepts 2,048 bytes. To keep a useful record, your code needs to say what it measured, when it measured it,
and which download it belongs to. A **meter** names the quantity and its unit. Your code supplies a recipient that
accepts each reading and decides how to keep or combine it.

Meter supports accounting and audit facts. It is not a runtime metrics exporter. Dropping an operational metric may be
acceptable; dropping a required usage record can change billing or audit outcomes.

| Role | Example | Why it matters |
| --- | --- | --- |
| Quantity definition | download.bytes, unit byte, sum aggregation | Every recipient interprets the same unit |
| Reading | 2048 bytes for download:asset-1 | One fact belongs to one logical download |
| Recipient | The accepted array | Successful recording means this callback accepted the fact |
| Billing policy | Application-owned decision | Acceptance alone does not charge an account |

The first example makes this handoff visible without a billing provider. The [billing-policy boundary](#keep-measurement-separate-from-billing-policy)
explains which decisions remain with the application.

## Record the bytes accepted from one download

Define a byte counter, attach a recipient, and record one 2,048-byte download. Both output values are 2048: one comes
from the returned occurrence and the other from the recipient that accepted it. The array is local evidence of
acceptance.

Run from this checkout after `mise run prepare`. Save the block as `download-usage.ts` at the checkout
root and run `mise exec -- deno run download-usage.ts`.

```ts runnable=download-usage.ts
import * as context from '@okikio/context';
import * as effect from '@okikio/capability/effect';
import * as meter from '@okikio/capability/effect/meter';
import { MeterReadingSchema } from '@okikio/capability/effect/meter';
import * as schema from '@okikio/schema';

// Declare what is counted; the recipient decides how to retain it.
const Bytes = meter.define({
  id: 'download.bytes',
  unit: 'byte',
  aggregation: 'sum',
});

await using owner = context.create({ id: 'download' });

// In-memory acceptance lets us compare the received reading with the returned
// one.
const accepted: number[] = [];
const ctx = effect.scope(owner, {
  effects: [meter.effect(Bytes)],
  emitter: {
    /** Keep the accepted number in this demo's array. A restart loses it. */
    async emit(_ctx, occurrence) {
      accepted.push(
        (await schema.parse(MeterReadingSchema, occurrence.value)).value,
      );
    },
  },
});

// Recording awaits the recipient, so an unavailable recipient cannot look like
// accepted usage.
const occurrence = await meter.record(ctx, Bytes, 2048, {
  key: 'download:asset-1',
});

// Inspect the same reading on both sides of the handoff.
console.log((await schema.parse(MeterReadingSchema, occurrence.value)).value);
console.log(accepted.join(','));
```

Expected output:

```text output
2048
2048
```

## Keep measurement separate from billing policy

`@okikio/capability/effect/meter` gives one measurable quantity a stable, import-safe definition. Recording a
measurement is modeled as a required `@okikio/capability/effect` occurrence, so the meter package does not need its own
delivery, retry, or durability system.

Use a meter when application code needs to say **what was measured**. Do not use it for quota admission, billing policy,
aggregation storage, telemetry export, or concurrency limits.

## Declare the quantity and unit

Define a meter without performing I/O:

```ts
import * as meter from '@okikio/capability/effect/meter';

const DownloadBytes = meter.define({
  id: 'download.bytes',
  description: 'Bytes accepted from a source.',
  unit: 'byte',
  aggregation: 'sum',
});
```

`meter.effect(DownloadBytes)` returns the exact declared effect definition for that measurement. An activity or workflow
can declare it before runtime work starts:

```ts
const Download = activity.define({
  id: 'download',
  // input, output, and other declarations omitted here
  effects: [meter.effect(DownloadBytes)],
});
```

## Record a measurement

`record()` requires an effect-aware Context and a caller-stable key:

```ts
await meter.record(ctx, DownloadBytes, bytesRead, {
  key: `download:${assetId}:bytes`,
  attributes: {
    format: 'mp4',
    source: 'remote',
  },
});
```

The timestamp comes from `ctx.clock`, not ambient `Date.now()`. The returned Promise resolves when the current effect
owner accepts responsibility for the measurement. It does **not** mean a downstream warehouse, billing provider, or
telemetry service has already processed it.

## Accept readings in an explicit sink

The recording operation returns `Promise<EffectOccurrence>`. The sink receives the validated occurrence and decides when
to acknowledge it. Here the application keeps accepted keys and readings in a Map. Repeating a key replaces the same
local entry; it does not add a second reading.

Save this separate program as `accepted-readings.ts` and run `mise exec -- deno run accepted-readings.ts`.

```ts runnable=accepted-readings.ts
import * as context from '@okikio/context';
import * as effect from '@okikio/capability/effect';
import * as meter from '@okikio/capability/effect/meter';
import { MeterReadingSchema } from '@okikio/capability/effect/meter';
import * as schema from '@okikio/schema';

// Declare what is counted; the recipient decides how to retain it.
const Bytes = meter.define({
  id: 'download.bytes',
  unit: 'byte',
  aggregation: 'sum',
});
const accepted = new Map<string, number>();

await using owner = context.create({ id: 'download' });
const ctx = effect.scope(owner, {
  effects: [meter.effect(Bytes)],
  emitter: {
    /** Retain the checked value by key; this Map is not a billing ledger. */
    async emit(_ctx, occurrence) {
      const reading = await schema.parse(MeterReadingSchema, occurrence.value);
      accepted.set(occurrence.key, reading.value);
    },
  },
});
await meter.record(ctx, Bytes, 2048, { key: 'asset-1:bytes' });
await meter.record(ctx, Bytes, 2048, { key: 'asset-1:bytes' });
console.log(accepted.size, accepted.get('asset-1:bytes'));
```

Expected output:

```text output
1 2048
```

The meter names the measurement and checks the reading. The emitter decides whether it can accept that reading.
If it throws, `record()` rejects, and you decide whether to try again. An emitter that saves readings must save
the key and reading together before it returns. The Map in this example loses both when the process exits.
It does not charge an account or deliver data to a warehouse. Closing the Context runs cleanup, but it does not
undo a reading an external service already accepted.

## Keep values exact

A JavaScript number holds integers exactly only up to 2^53. A byte count or a CPU time in nanoseconds can pass that
limit, and a price in credits needs exact decimal digits. Declare the value kind when you define the meter:

| Kind | Accepts | Wire form | `meter.value()` gives |
| --- | --- | --- | --- |
| `number` (when omitted) | a finite number | JSON number | number |
| `integer` | a safe integer, a bigint, or base-10 integer text | JSON number up to 2^53, text above | bigint |
| `decimal` (needs `scale`) | decimal text, a bigint, or a safe integer | text, at most 38 digits and `scale` fraction digits | text |

```ts
const CpuTime = meter.define({
  id: 'cpu.time',
  unit: 'ns',
  aggregation: 'sum',
  value: 'integer',
});
const Credits = meter.define({ id: 'credits', value: 'decimal', scale: 4 });

await meter.record(ctx, CpuTime, 18_446_744_073_709_551_615n, {
  key: 'job-1:cpu',
});
await meter.record(ctx, Credits, '12.3456', { key: 'job-1:credits' });
```

A reading with a text value carries `revision: 2`. A reader that knows only revision 1 then fails on that record
instead of reading a wrong number. A meter defined without a kind keeps `number`, so stored readings keep their meaning.
Use `meter.readingSchema(kind, scale)` to check a stored reading of any kind, and `meter.value(definition, reading)` to
get its exact value.

## Declare reading attributes

Two writers can name one dimension in two ways, such as `region` and `zone`. Declare the attributes of a meter to give
each one a single name and type:

```ts
const Requests = meter.define({
  id: 'request.count',
  value: 'integer',
  attributes: {
    region: { type: 'string', required: true },
    zone: { type: 'string', deprecated: { since: '1.2.0', use: 'region' } },
    operation: { type: 'string', cardinality: 'high' },
  },
});
```

| Case | Result |
| --- | --- |
| A required attribute is missing, or a value has the wrong type | Keep the quantity and mark the attribute as `missing` or `invalid` in `issues` |
| The reading has an attribute the meter does not declare | The attribute stays; one `meter.attribute.unknown` warning per name |
| A `low` attribute gets more than `limit` (default 64) distinct values in one hour | Keep the raw value and mark `overflow`. Only grouped results use `other`. |
| A stored reading has a deprecated attribute with `use` | `meter.readAttributes()` copies its value to the new name |

The context instrument receives warnings. Each reading keeps its own diagnostics even when telemetry is off.
Use `meter.groupAttributes(definition, reading.attributes, reading.issues)` to group low-cardinality values.
Keep missing or invalid dimensions out of attributed totals. High-cardinality values stay on the raw reading.

Use `meter.observation(definition, occurrence)` to turn an accepted reading into a report row. For an integer
meter the row value is a bigint, including when the stored quantity used decimal text. A row missing a required
region still contributes to the total. Put it in an unattributed group and keep the original diagnostic.

## Record standard usage

Each counter retains its source `measurement.from`, `measurement.to` and `measurement.scope`. The reading's
`at` comes from the recording clock and can be later. The network meters declare `networkScope` as `namespace`
because their byte counters can cover more than one process.

Use `standard.usageBatch()` when you need to recover from partial delivery. It returns the accepted prefix and
the original error at the first failed counter. The index counts available counters only. Reuse the original
keys when retrying with an idempotent recipient. `standard.usage()` throws the original error.

`@okikio/capability/effect/meter/standard` defines the usage meters once, so every product names them the same way.

| Meter | Unit | Aggregation |
| --- | --- | --- |
| `usage.cpu.user`, `usage.cpu.system`, `usage.cpu.throttled` | `ns` | sum |
| `usage.memory.peak` | `byte` | max |
| `usage.io.read`, `usage.io.write` | `byte` | sum |
| `usage.net.rx`, `usage.net.tx` | `byte` | sum |
| `usage.wall` | `ns` | sum |
| `usage.queue.wait` | `ns` | histogram, with `low` attributes `scope.1` and `scope.2` |

All of them have exact `integer` values. `standard.usage(ctx, delta, { key })` records one reading per available
counter of a delta from [`@okikio/runtime/usage`](../../../packages/runtime/usage/README.md). An unavailable counter
gives no reading, because a missing value is not zero usage.

```ts
import * as usage from '@okikio/runtime/usage';
import * as standard from '@okikio/capability/effect/meter/standard';

const { usage: used } = await usage.measure(
  ctx,
  { pid: 'self' },
  () => resize(image),
);
await standard.usage(ctx, used, {
  key: `resize:${image.id}`,
  attributes: { kind: 'resize' },
});
```

## Catalogs

Use `catalog()`, `select()`, and `compose()` to list, choose, and combine named meters. They use the same rules
as `@okikio/collection/catalog`. Call them without starting a service to accept measurements.

```ts
const Meters = meter.catalog('media', {
  DownloadBytes,
  Requests: meter.define({ id: 'request.count', unit: 'request' }),
});

const NetworkMeters = meter.select(
  Meters,
  ['DownloadBytes', 'Requests'] as const,
);
const declared = meter.compose(NetworkMeters);
console.log(declared.map((entry) => entry.id).join(','));
```

## Reading contract

`MeterReadingSchema` is the executable schema for the value emitted by `record()`. Use it when a store needs
to validate the exact measurement envelope without invoking the meter runtime. It reads stored data, so it keeps fields
it does not know: a newer writer that adds a field does not break an older reader. `record()` writes only the declared
fields.

## Decide which bookkeeping to keep in your application

| Convenience      | Manual equivalent                                                                                                            | Concrete value                                                                |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `meter.define()` | freeze measurement identity/unit/aggregation metadata yourself                                                               | one stable measurement definition                                             |
| `meter.record()` | read the context clock, build the reading envelope, create the declared effect occurrence, and submit it to the effect owner | measurement recording reuses effect acceptance instead of inventing transport |

The manual equivalent is an immutable measurement definition plus a timestamped record that you hand to your own outbox
or callback. `@okikio/capability/effect/meter` standardizes that shape and deliberately reuses
`@okikio/capability/effect` for delivery instead of inventing another transport mechanism.

## Source guide

The paths below are relative to the [package directory](../../../packages/capability/effect/meter).

1. `mod.ts` contains the definitions, catalog helpers, effect mapping, and `record()` operation.
2. `schema.ts` contains `MeterReadingSchema` and its validated reading type.
3. `types.ts` contains the public meter definition and catalog contracts.
4. `mod.test.ts` shows validation and effect emission behavior.
5. Read `@okikio/capability/effect` when you need to understand acceptance, durability, or delivery after `record()`.

The README is the primary user documentation.

## Validator independence

`MeterReadingSchema` implements Standard Schema and Standard JSON Schema directly. `@okikio/capability/effect/meter`
therefore does not require Zod to validate or document its stable reading record. Applications can use any Standard
Schema implementation for surrounding domain schemas.
