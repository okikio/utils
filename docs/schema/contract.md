# Share one data contract with other languages

A TypeScript service writes an effect record, and a Rust worker must read it. The shape is easy to share as JSON
Schema. The behavior is not: a refine, a transform or a closure default does not appear in a JSON Schema document, so
the Rust reader silently accepts values that TypeScript rejects, or omits a default that TypeScript adds.

`@okikio/schema/contract` makes that loss visible and refuses it by default.

## Define a contract

```ts
import * as schema from '@okikio/schema';
import * as wire from '@okikio/schema/wire';
import * as contract from '@okikio/schema/contract';

export const Policy = contract.define(
  'session.policy',
  1,
  wire.object({
    leaseMs: contract.safeInteger({ minimum: 1 }),
    maximumBorrows: schema.defaults(contract.safeInteger({ minimum: 1 }), 1),
  }),
  {
    limits: { bytes: 4096 },
    fixtures: {
      accept: [{
        name: 'default borrows',
        input: { leaseMs: 30 },
        output: { leaseMs: 30, maximumBorrows: 1 },
      }],
      reject: [{ name: 'zero lease', input: { leaseMs: 0 } }],
    },
  },
);

Policy.document(); // the portable form; throws ContractError when the profile does not allow a place
```

| Part | Rule |
| --- | --- |
| `id` | Dot-separated lower-case words. Never reuse an id for a different meaning |
| `version` | Major version, from 1. A breaking change makes a new version |
| `read` | `preserve` (default) keeps unknown object fields; `exact` rejects them |
| `write` | Always `exact`: writers write only declared fields |
| `limits` | `bytes`, `depth` and `nodes` that every reader checks before it parses |
| `fixtures` | Values every reader accepts (with the expected output) or rejects |

`document()` runs every case through the TypeScript reader first, so a case can never disagree with the reader it
describes.

## Replace closures with named rules

The `portable` profile (the default) fails the export at each place that another language cannot run:

| Place | Replace it with |
| --- | --- |
| `schema.defaults(x, () => value)` | `schema.defaults(x, value)`: a constant JSON value, written as `default` |
| `schema.refine(...)` on a timestamp | `contract.instant()` (`rfc3339-instant`) |
| `schema.number({ integer: true })` that must stay exact | `contract.safeInteger()` (`safe-integer`) |
| An integer above 2^53 as text | `contract.integer()` (`integer-string`) |
| A decimal amount | `contract.decimal({ digits, scale })` (`decimal-string`): optional limits on all digits and on digits after the point |
| A length limit in UTF-16 units | `contract.length()` (`length`) |
| `schema.unknown()` | `contract.json({ maximumDepth, maximumNodes })` (`json`) |
| `schema.oneOf([...])` that can grow | `contract.open([...])`: known values, other strings stay readable |

Each rule has one TypeScript implementation (`contract.check()`) and one implementation in each other runtime. Both run
the shared cases in `packages/schema/contract/fixtures/rules.json`.

A contract that only TypeScript reads can use `profile: 'typescript'`. Its document lists the opaque places in
`opaque` instead of failing.

## See what a profile finds

```ts
import * as schema from '@okikio/schema';
import * as contract from '@okikio/schema/contract';

contract.scan(
  schema.object({
    at: schema.defaults(schema.string(), () => new Date().toISOString()),
  }),
).issues;
// [{ kind: 'closure-default', direction: 'input', path: '/properties/at' }]
```

`scan()` projects both directions with `libraryOptions: { contract: true }` and walks every subschema. It never runs a
validator. A plain `schema.jsonSchema()` call does not add the contract keywords.

## Export a bundle

```ts
import * as contract from '@okikio/schema/contract';

const { index, documents } = await contract.bundle([Policy], {
  source: { repository: 'github.com/owner/repo', commit: 'abc1234' },
  generator: { name: 'contracts', version: '1.0.0' },
});
// index.entries[0].path === 'session/session.policy.json'
// index.entries[0].digest === 'sha256:…' (canonical JSON of the document)
```

A bundle is `index.json` (format `okikio.contract.bundle.v1`, source, generator, entries and digest) plus one file per
contract. Digests use the canonical JSON of each document, so the source commit and the file formatting do not change
them. `contract.verify(index, documents)` checks files read back from disk.

## Test newer writers without writing the cases

A newer writer can add a field or an open enum value before every reader knows it. `contract.derive(document)` builds
those cases from each accepted case: it adds the field `newerWriterField` to every object that keeps unknown fields, and
replaces each open enum value with `newer-writer-value`. The reader must return both unchanged. `document()` runs them
with the authored cases, so a contract with `read: 'preserve'` and a strict reader fails its export.

## Classify a change

```ts
import * as contract from '@okikio/schema/contract';

const { compatible, changes } = contract.diff(before, after);
```

| Class | Examples |
| --- | --- |
| `additive` | A new optional field; a new open enum value; a removed rule or limit on the input |
| `deprecating` | A field marked deprecated; a deprecated field removed |
| `breaking` | A removed field; a new required input field; a changed type, rule, bound or default; a new closed enum value in the output |

`compatible` is true when no change is breaking, or when the major version increased.

## Contracts of this repository

`mise run contracts` exports the catalog in `tools/contracts/mod.ts` to `contracts/`. Today that is the package list
`contracts` of `@okikio/capability/effect/export`: the effect envelope, the meter readings of the number, integer and
decimal kinds, and the session reference and policy. After a contract changes, run `mise run contracts` and commit
the result.

`mise run check:contracts` does two checks. CI runs it in the source lane.

1. It fails when `contracts/` differs from a fresh export, and lists the class of each contract change.
2. It compares `contracts/` with a base revision through `diff()`, and fails on a breaking change that keeps the same
   major version, on a removed contract and on a lower version. Additive and deprecating changes, new contracts and new
   major versions are notices. In a pull request, the base is the pull request's base branch; locally, pass
   `mise run check:contracts -- --base origin/main`. Without a base, this check is skipped.

To make a breaking change, raise the version in `define()` and keep the old version for old readers when they still
need it.

`effects(definitions)` in the same module builds one envelope contract per effect, whose `value` is that effect's own
schema. `meters(definitions)` builds one reading contract per meter, with the value kind and scale of that meter. A
package that owns effects or meters adds them to the catalog to export them.
