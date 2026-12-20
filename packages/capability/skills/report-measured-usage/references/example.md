# Check a reading for a browser breakdown

Import and reuse the actual declaration your recipient used. When rendering an old receipt, keep its original diagnostics alongside the checked view.

```ts
import * as attribute from '@okikio/capability/attribute';
import * as meter from '@okikio/capability/effect/meter';
import * as schema from '@okikio/schema';

const Browser = attribute.define({ id: 'browser', value: schema.oneOf(['http', 'chromium']) });
const Bytes = meter.define({
  id: 'download.bytes',
  unit: 'byte',
  attributes: [attribute.use(Browser, { required: true })],
});
const saved = { value: 100, attributes: { source: 'manual' } };
const checked = await meter.attributes(Bytes, saved.attributes);
console.log(saved.value, checked.values.browser, checked.issues.map((issue) => issue.code));
// 100 undefined ["missing-attribute", "unknown-attribute"]
```

Pass the 100 bytes with no browser column to the report. Group by the browser column and sum the numeric bytes column. Display the amount from its reserved unattributed group. A user can reproduce a report when the receipt, report definition and interval are retained.
