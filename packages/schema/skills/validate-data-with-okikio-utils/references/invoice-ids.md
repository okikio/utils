# Validate data at a boundary

```ts runnable
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';

const InvoiceId = codec.identity(schema.string({ minLength: 1 }));
const id = await codec.read(InvoiceId, 'inv-42');
console.log(await codec.write(InvoiceId, id));
try {
  await codec.read(InvoiceId, '');
} catch {
  console.log('empty ID rejected');
}
```

```text output
inv-42
empty ID rejected
```

For timestamps use `DateSchema` from `@okikio/schema/time`. Use the installed package's `codec/README.md`
for object policies, optional fields, and JSON Schema projection.
