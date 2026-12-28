# Change stored data without breaking older or newer code

A service writes a job record with `{ "name": "resize" }`. A later release adds `priority`. During a rolling deploy,
old and new code run at the same time, and stored records from last month are still read. A strict object schema
fails on any field it does not know, so one added field can break every older reader.

`@okikio/schema/wire` reads stored and wire data tolerantly and writes it strictly:

| Tool | What it does |
| --- | --- |
| `wire.object(fields)` | Reads the declared fields and keeps every unknown field |
| `wire.versioned(id, revisions, { forward })` | Reads every published revision, migrates it to the latest, and writes only the latest |
| `wire.deprecated(reader, { since, use, write })` | Marks a field that is still read but no longer written |

Input from untrusted callers, such as an HTTP body or a command-line flag, keeps the strict default of
`@okikio/schema`. The default object policy does not change.

## Follow the change rules

| Change | Rule |
| --- | --- |
| Add an optional field | Same revision. Old readers keep it; they never fail |
| Add a required field | New revision, with an `up` step that fills it from the previous revision |
| Remove a field | Deprecate it first: read, not written. Remove it after every reader runs a release that does not need it |
| Rename a field | Write both names for one release (`write: true`), read either, then write only the new name |
| Change a type | Use a new field name. Never change the meaning of an existing name |
| Narrow allowed values | New revision. Readers of the old revision still accept old values |

## Define a versioned contract

```ts
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';

const Job = wire.versioned(
  'job',
  [
    {
      revision: 1,
      schema: wire.object({
        name: schema.string(),
        zone: schema.optional(schema.string()),
      }),
    },
    {
      revision: 2,
      schema: wire.object({
        name: schema.string(),
        priority: schema.number({ integer: true, minimum: 1, maximum: 5 }),
        zone: wire.deprecated(schema.optional(schema.string()), {
          since: '1.1.0',
          use: 'region',
        }),
        region: schema.optional(schema.string()),
      }),
      up: (previous: { name: string; zone?: string }) => ({
        ...previous,
        priority: 3,
      }),
    },
  ] as const,
);

Job.parse({ name: 'resize', zone: 'eu' }); // { name: 'resize', zone: 'eu', priority: 3, region: 'eu' }
Job.encode(Job.parse({ name: 'resize', zone: 'eu' })); // { name: 'resize', priority: 3, region: 'eu', revision: 2 }
```

- A record without `revision` is revision 1.
- Every revision reads tolerantly, so a newer writer that added an optional field in the same revision is read.
- A record from a newer revision is read with the latest schema and its unknown fields kept. Use `forward: 'reject'`
  to throw `RevisionError` instead.
- `encode()` checks the value, writes only declared fields, leaves out deprecated fields unless `write: true`, and adds
  `revision`.
- `jsonSchema()` gives the JSON Schema of each revision. A deprecated field has `deprecated: true`.

## Test behavior, not shapes

- Keep examples of each published revision in `fixtures/revisions/<contract>/<revision>.json`. Never edit them. A new
  revision adds a new file.
- Check that the latest reader decodes every old fixture, and that a reader decodes a record from a newer revision.
- For each `up` step, generate records of the previous revision and check that they migrate to valid records.
- Assert the fields a test is about. Do not deep-compare whole objects, so an added field does not fail a test.
