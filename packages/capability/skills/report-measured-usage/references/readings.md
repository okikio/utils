# Check a reading for a browser breakdown

Use the same browser field when reading the saved receipt and grouping downloads. The second receipt has a source but no browser. Keep its bytes in the total and show the missing dimension separately.

```ts runnable
import * as aggregation from '@okikio/capability/aggregation';
import * as query from '@okikio/query';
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
const saved = { value: 100, attributes: { source: 'manual' } };
const checked = await meter.attributes(Bytes, saved.attributes);
const Downloads = query.selection({
  fields: {
    browser: query.field(Browser.value),
    bytes: query.field(schema.number({ minimum: 0 })),
  },
});
const Report = aggregation.define({
  id: 'downloads.by-browser',
  selection: Downloads,
  groupBy: ['browser'],
  measures: { bytes: aggregation.sum('bytes') },
});
const report = await aggregation.evaluate(Report, [
  { browser: 'http', bytes: 30 },
  { ...checked.values, bytes: saved.value },
]);

for (const group of report.groups) {
  console.log(
    group.dimensions.browser ?? group.kind,
    group.measures.bytes.value,
  );
}
```

```text output
http 30
unattributed 100
```

Keep the 100 bytes in the total. Store the original receipt and its attribute
issues so a future report can explain why those bytes lack a browser.
