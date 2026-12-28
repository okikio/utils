# Save a measurement with the definition that explains it

A browser value may be required today and optional next month. Save the reading with its definition if support or billing
will need to explain the original result after the policy changes. The writer takes the exact meter used by your recipient.
The application owns durable storage and deduplication.

```ts runnable
import * as attribute from '@okikio/capability/attribute';
import * as effect from '@okikio/capability/effect';
import * as meter from '@okikio/capability/effect/meter';
import * as archive from '@okikio/capability/effect/meter/archive';
import * as context from '@okikio/context';
import * as schema from '@okikio/schema';

const Browser = attribute.define({
  id: 'browser',
  value: schema.oneOf(['http', 'chromium']),
});
const Bytes = meter.define({
  id: 'download.bytes',
  unit: 'byte',
  attributes: [attribute.use(Browser, { required: true })],
});
const writer = await archive.create([Bytes]);
const saved: archive.RecordType[] = [];
await using owner = context.create({ id: 'archive-demo' });
const ctx = effect.scope(owner, {
  effects: [meter.effect(Bytes)],
  emitter: {
    async emit(_ctx, occurrence) {
      saved.push(await writer.record(occurrence));
    },
  },
});

await meter.record(ctx, Bytes, 100, { key: 'download:asset-1' });
const [row] = await archive.read(JSON.parse(JSON.stringify(saved[0])));
console.log(row?.value.value, row && archive.issues(row)[0]?.code);
```

```text output
100 missing-attribute
```

Save one record with `writer.record(occurrence)`, or use `writer.batch(occurrences)` to store a shared definition once.
Persist the compact batch as one object, because its record positions refer to the definitions in that object. A repeated
record still has its original occurrence key. Ensure your sink has a uniqueness policy for that key.

The writer accepts meters with reusable attribute declarations and portable schema directions. It also accepts portable
meters without declarations. An inline legacy attribute map or an opaque schema cannot describe its policy for later readers.
The reader verifies the definition links and structural limits. The saved data still needs a trusted storage owner.
