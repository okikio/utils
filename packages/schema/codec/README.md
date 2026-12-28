# `@okikio/schema/codec`

An API sends a timestamp as text. Your JavaScript code wants a `Date` so it can compare times, and the API still needs
text when you send that value back. A codec keeps both rules together:

| Direction | Given | Returns after validation |
| --- | --- | --- |
| Decode | Timestamp text from the API | A JavaScript `Date` |
| Encode | A JavaScript `Date` | Timestamp text in the codec's standard form |

Run the example to see the timestamp make that round trip. The text you see at the end comes from encoding the
`Date`, so the program is testing both directions.

From a checkout of this experimental workspace, run `mise trust`, `mise install`, then `mise run prepare` at the repository root. Save the following program as `example.ts` and run `mise exec -- deno run example.ts`. These commands use the workspace export maps; they do not assume a published registry version.

```ts runnable
import * as codec from '@okikio/schema/codec';
import { DateSchema } from '@okikio/schema/time';

// Decode transport text into a Date, then encode the application value back to
// the declared wire format.
const value = await codec.decode(DateSchema, '2026-01-01T00:00:00.000Z');
console.log(await codec.encode(DateSchema, value));
```

```text output
2026-01-01T00:00:00.000Z
```

## Author the two timestamp directions explicitly

Use the built-in `DateSchema` for its documented UTC wire grammar. To understand what `define` connects, this custom variation requires the application's exact millisecond UTC spelling. The decoder checks that text before constructing a Date; the encoder checks the Date before calling `toISOString`. These two validators are explicit, so the library does not have to guess an inverse.

Save this complete variation as `timestamp-codec.ts` and run `mise exec -- deno run timestamp-codec.ts` after the same checkout setup.

```ts runnable=timestamp-codec.ts
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';

// Accept one canonical spelling and reject dates that JavaScript would normalize.
const UtcTextSchema = schema.refine(
  schema.string(),
  (text) =>
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(text) &&
    Number.isFinite(Date.parse(text)) && new Date(text).toISOString() === text,
  'Use a valid millisecond UTC timestamp.',
);

// Author both directions: decoding alone cannot supply the inverse policy.
const TimestampCodec = codec.define({
  decode: schema.transform(UtcTextSchema, (text) => new Date(text)),
  encode: schema.transform(
    schema.refine(
      schema.date(),
      (date) => date.getUTCFullYear() >= 0 && date.getUTCFullYear() <= 9999,
      'Use a four-digit UTC year.',
    ),
    (date) => date.toISOString(),
  ),
});

// Compose the conversion into a record, then use the decoded Date.
const record = codec.object({ savedAt: TimestampCodec });
const profile = await codec.decode(record, {
  savedAt: '2026-01-01T00:00:00.000Z',
});
console.log(profile.savedAt instanceof Date);
console.log(JSON.stringify(await codec.encode(record, profile)));

// A bad saved field produces a path the caller can show beside that field.
try {
  await codec.decode(record, { savedAt: 'yesterday' });
} catch (error) {
  if (!(error instanceof schema.SchemaValidationError)) throw error;
  console.log(JSON.stringify(error.issues[0]?.path));
}
```

```text output
true
{"savedAt":"2026-01-01T00:00:00.000Z"}
["savedAt"]
```

The object codec adds the `savedAt` property to the issue path, so a form can highlight the actual field. Catch only the expected validation error; an unexpected bug in a conversion remains a thrown error. This custom wire policy is deliberately narrower than every ISO timestamp. It does not replace the built-in time profiles or guarantee JSON safety for arbitrary other application fields.

## Keep each validation direction explicit

Author a codec with `define({ decode, encode })`. Both fields accept Standard Schema validators, including owned
synchronous builders and asynchronous validators. The four type positions are separate: decode input, decoded
application output, encode input, and encoded output. An encoder validates its own direction instead of feeding an
application output back through the decoder.

`object(shape)`, `array(codec)`, `optional(codec)` and `nullable(codec)` compose both directions. Objects own snapshots
of their codec shape and reject non-data properties; validation issues retain complete child paths. Returned composed
containers are frozen at the outer level, while arbitrary child values retain the ownership defined by their schemas.
Optional properties can be omitted in the inferred types and remain absent in parsed objects. Explicit `undefined`
properties remain present.

Object codecs strip undeclared keys by default. Set each direction's policy when provider growth and authored output
need different rules:

Save this example as `profile-directions.ts` and run `mise exec -- deno run profile-directions.ts` from the same
checkout. It compares what the decoder retains from input with what the encoder accepts for output.

```ts runnable=profile-directions.ts
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';

const ProfileCodec = codec.object({
  id: codec.identity(schema.string()),
}, {
  decode: { unknownKeys: 'preserve' },
  encode: { unknownKeys: 'reject' },
});

const profile = await codec.decode(ProfileCodec, {
  id: 'a',
  providerVersion: 2,
});
// profile.id is string; profile.providerVersion is unknown.
const outbound = await codec.encode(ProfileCodec, { id: profile.id });
console.log(profile.id, profile.providerVersion);
console.log(JSON.stringify(outbound));
```

```text output
a 2
{"id":"a"}
```

The decoder accepts new provider fields while still validating `id`. The encoder checks a deliberately authored outgoing
record. Passing that entire preserved provider record to a rejecting encoder would reject its extra fields; select
outgoing properties explicitly or choose a different encoder policy. Accessors and non-data objects still reject under
every policy.

Inputs accept named TypeScript interfaces without requiring an unknown-key index signature. Known fields keep their
declared types. If a direction or its policy is optional in a configuration type, output inference retains the possible
strip default; only an explicitly present preserve policy promises an unknown-field output index signature.

`Contract` is the shared schema-or-codec type for consumers such as Failure, Effect, Workflow and Storage.
`ContractInput`, `ContractOutput` and `ContractEncoded` preserve their exact directional types. Use
`read(contract, value)` for incoming values and `write(contract, value)` for application-to-wire conversion.
`input(contract)` and `output(contract)` expose those Standard Schema directions when a consumer needs validation
metadata.

Use `identity()` when the application and the value you send or store use the same form. An invoice ID stays
the same string in both directions. The validator still checks each argument.

```ts runnable
import * as schema from '@okikio/schema';
import * as codec from '@okikio/schema/codec';

const InvoiceId = codec.identity(schema.string({ minLength: 1 }));
const incoming = 'inv-42';
const id = await codec.read(InvoiceId, incoming);
const outgoing = await codec.write(InvoiceId, id);
console.log(outgoing === incoming, outgoing);
```

```text output
true inv-42
```

A native validator such as `schema.string()` already supports `write()` directly. Wrap a third-party validator
with `identity()` only if it returns its own output unchanged when it validates it again. Use `define()` to
supply both directions when reading changes the form, such as turning timestamp text into a Date.

A codec does not guarantee JSON safety, durability, idempotent side effects or a particular transport. The transport
validates its supported representation and controls its own byte, depth and resource limits.

## Choose adjacent capabilities

Schema validates values; Codec distinguishes application and wire directions. An identity claim must be explicit when no
reverse transformation is available.

The [package choice map](../README.md#choose-an-entry-point) lists the other public entries and when to use them.

## Describe a composed codec

Pass `definition.decode` or `definition.encode` to `schema.jsonSchema`. Choose `'input'` for the values a direction
accepts and `'output'` for the values it returns. Object, array and nullable codecs pass that choice to their
children. A stripping object accepts extra input fields and leaves them out of its output.

Wrap a field with `codec.optional` to allow its absence. A present field still needs a JSON value. An optional
codec on its own or as an array item cannot describe `undefined` as JSON. Projection throws for those cases and
for a child direction with no JSON Schema converter. Validation continues to use the original codecs.
