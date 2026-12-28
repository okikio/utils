# Record usage when its attributes are incomplete

A download reports 30 bytes with a known browser, then another reports 100 bytes before its browser can be identified.
Billing still sees 130 bytes. A browser breakdown shows 30 bytes for HTTP and 100 as **Unattributed**, so an operator can see
that the second download happened and decide whether the missing metadata warrants investigation.

## Record, store, and report

1. Declare reusable attributes with `attribute.define` and attach them to a meter with `attribute.use`. A declaration
   describes how to check one property. `required: true` asks for a diagnostic when the property is missing.
2. Submit the measured value with a stable occurrence key. `meter.record` and `meter.recordBatch` wait for your effect
   recipient. The amount survives missing, invalid, and undeclared attributes on a structurally valid reading.
   Cyclic, oversized, and otherwise unrepresentable input can still reject before the recipient accepts it.
3. Make the recipient responsible for retention and replay. A durable workflow can persist the encoded effect in its
   outbox. The final recipient should enforce a unique key scoped by tenant and meter and compare incoming payloads on a
   repeated key. Commit storage before acknowledging delivery. An in-memory recipient has process lifetime only.
4. Read the saved quantity, timestamp, supplied attributes, and diagnostics separately. Use `meter.attributes(Bytes, raw)`
   to check the saved attributes against a supplied definition. The effect already contains the diagnostics from
   acceptance. Store a reference to the definition revision with each persisted reading so a later policy review can
   distinguish capture-time checks from a current interpretation. Keep units constant within a report.
5. Feed checked report columns to `aggregation.evaluate`. An omitted grouping value produces an `unattributed` group.
   The amount still contributes when the report has selected the row. A bounded overflow group has a different meaning
   and should have its own label. Check report coverage separately from the numerical accuracy of each calculation.

For example, a meter can accept measurements independent of browser coverage.

```ts
import * as attribute from '@okikio/capability/attribute';
import * as meter from '@okikio/capability/effect/meter';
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

const checked = await meter.attributes(Bytes, { source: { name: 'manual' } });
// checked.values.browser is undefined.
// checked.issues identifies the missing browser and undeclared source.
```

The [worked meter example](meter.md) shows how to create the effect recipient. The receipt-to-report fixture
in the meter package proves that a checked browser and an absent browser contribute 30 and 100 bytes respectively.
Use integer or decimal meters for exact accounting when the quantity or a later sum can exceed JavaScript's safe
integer range. A visual report can show the total, a breakdown, and a count of missing browser values without
converting omitted data into zero or inventing a browser value.

## Preserve meaning across definition revisions

Keep the receipt as the authoritative observation, including its stable key and original diagnostics. Make rendering
and materialized rollups rebuildable. A rolling hour or a browser breakdown can change without rewriting past readings.
When grouping by a newer definition, expose the chosen report policy and how many readings lack usable data.

The [meter archive](../../../packages/capability/effect/meter/archive/README.md) supports a self-contained expanded record and a compact batch with a shared definition table.
The TypeScript fixture changes the current browser enum and still explains the old reading from its saved definition.
Verify that a Rust consumer can read the same archive fixtures before adopting this envelope across languages. Treat the whole compact archive as the storage unit because
its rows refer to table entries in that object.

## Review order

| Pull request | Observable behavior | Proof required before release |
| --- | --- | --- |
| Naming and compatibility | A caller can distinguish invoking an Activity, requesting a parent response, and checking a policy. | Existing and preferred entry points return the same receipt or denial, with unchanged worker frames. |
| Query and attribute definitions | A missing field differs from null, and reusable attributes can be checked alongside a retained source record. | Paired runtime and type fixtures, including the public npm and JSR subpath exports. |
| Meter and aggregation | Incomplete metadata remains visible and measured quantities stay in the report. | Receipt-to-report replay fixture, original wire regression tests, and large-group limits. |
| Archive and readers | An old record remains explainable after a definition revision. | Expanded/compact fixtures, digest and resource-limit tests, versioned compatibility across language readers. |
| Consumer guidance | A developer can look up the focused import, record a usage fact, and see what a report will show. | Runnable examples and installed-package checks. |
