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

export const Policy = contract.define('session.policy', 1, wire.object({
	leaseMs: contract.safeInteger({ minimum: 1 }),
	maximumBorrows: schema.defaults(contract.safeInteger({ minimum: 1 }), 1),
}), {
	limits: { bytes: 4096 },
	fixtures: {
		accept: [{ name: 'default borrows', input: { leaseMs: 30 }, output: { leaseMs: 30, maximumBorrows: 1 } }],
		reject: [{ name: 'zero lease', input: { leaseMs: 0 } }],
	},
});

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
| A decimal amount | `contract.decimal()` (`decimal-string`) |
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

contract.scan(schema.object({ at: schema.defaults(schema.string(), () => new Date().toISOString()) })).issues;
// [{ kind: 'closure-default', direction: 'input', path: '/properties/at' }]
```

`scan()` projects both directions with `libraryOptions: { contract: true }` and walks every subschema. It never runs a
validator. A plain `schema.jsonSchema()` call does not add the contract keywords.
