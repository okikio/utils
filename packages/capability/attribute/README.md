# Share an attribute contract

Define a browser name once when more than one consumer needs the same values. A
report may require a browser to group rows. A capture path can still preserve
an observation whose browser is missing.

```ts runnable=prepare-attributes.ts
import * as attribute from '@okikio/capability/attribute';
import * as schema from '@okikio/schema';

const Browser = attribute.define({ id: 'browser', value: schema.string() });
const fields = [attribute.use(Browser, { required: true })];
const complete = await attribute.prepare(fields, { browser: 'chromium' });
const incomplete = await attribute.prepare(fields, { source: 'manual' });
console.log(complete.values.browser);
console.log(incomplete.raw.source, incomplete.issues[0]?.code);
```

```text output
chromium
manual missing-attribute
```

Save `raw` with the observation. Display the checked `values` and show issues
where users need to understand missing or unusable fields. Preparation takes no
ownership of storage, reporting state, or delivery. A cycle, getter, or record
over the size limit rejects before the result can be saved.
