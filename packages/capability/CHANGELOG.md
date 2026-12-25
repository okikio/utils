# @okikio/capability

## 0.2.1 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.5, @okikio/collection (npm)@0.1.5, @okikio/context (npm)@0.1.5, @okikio/env (npm)@0.1.5, @okikio/query (npm)@0.2.1, @okikio/runtime (npm)@0.1.5, @okikio/scheduler (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/telemetry (npm)@0.1.5, @okikio/workflow (npm)@0.1.5

## 0.2.0 — 2026-12-22

### Minor changes

- [0a217f6e](https://github.com/okikio/utils/commit/0a217f6e608c40dade3de554e5fc6f13f257c436) Report sessions, ordered funnels, return periods, and adjacent state changes over dated events.
- [194b11e3](https://github.com/okikio/utils/commit/194b11e3c7d5483d7b1a4653aef66aab46dfebb1) Group reports by local calendar day, Monday-start week, or month in an explicit time zone.
- [896bc505](https://github.com/okikio/utils/commit/896bc505c6deaf4a580544c27492be9a8e2dca1e) Add typed query selections that preserve missing values, meter archives that retain their saved definitions, and bounded reports over measured observations. The Utils umbrella exposes the focused entry points.

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.4, @okikio/collection (npm)@0.1.4, @okikio/context (npm)@0.1.4, @okikio/env (npm)@0.1.4, @okikio/query (npm)@0.2.0, @okikio/runtime (npm)@0.1.4, @okikio/scheduler (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/telemetry (npm)@0.1.4, @okikio/workflow (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [2e0fbec1](https://github.com/okikio/utils/commit/2e0fbec16e9084c41d2efb9d43ae56cc81dc78d9) Name local Activity runs, requirement checks, HTTP sends, and parent requests explicitly. Keep the earlier names as deprecated aliases and document the replacement operations.
- Updated dependencies: @okikio/authz (npm)@0.1.3, @okikio/collection (npm)@0.1.3, @okikio/context (npm)@0.1.3, @okikio/env (npm)@0.1.3, @okikio/runtime (npm)@0.1.3, @okikio/scheduler (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/telemetry (npm)@0.1.3, @okikio/workflow (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.2, @okikio/collection (npm)@0.1.2, @okikio/context (npm)@0.1.2, @okikio/env (npm)@0.1.2, @okikio/runtime (npm)@0.1.2, @okikio/scheduler (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/telemetry (npm)@0.1.2, @okikio/workflow (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/authz (npm)@0.1.1, @okikio/collection (npm)@0.1.1, @okikio/context (npm)@0.1.1, @okikio/dispose (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/env (npm)@0.1.1, @okikio/runtime (npm)@0.1.1, @okikio/scheduler (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/telemetry (npm)@0.1.1, @okikio/workflow (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [ea5228e8](https://github.com/okikio/utils/commit/ea5228e8b990585ac6b8aa7b8516a8912fdb3768) Use `@okikio/capability/effect/export` to export portable contracts for other languages: the effect envelope, the
  meter reading and the session reference and policy. `effects(definitions)` builds one envelope contract per effect. The
  meter timestamp now uses the named rule `rfc3339-instant`, which accepts and rejects the same values as before. The
  session policy default of `maximumBorrows` is now the constant `1`, so other languages apply the same default.
- Publish the first test release on npm and JSR.
- [659e8f43](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [4c8261eb](https://github.com/okikio/utils/commit/4c8261eb36614aefd2453aba5078e8aa2e9d45af) Export the integer and decimal meter kinds as portable contracts.

  - `@okikio/schema/contract` adds the named rule `integer-string` and its reader `integer()`. The rule `decimal-string`
    accepts the optional limits `digits` (all digits) and `scale` (digits after the point), as in
    `contract.decimal({ digits: 38, scale: 2 })`.
  - `@okikio/capability/effect/meter/schema` checks integer and decimal values with these named rules instead of a
    pattern and a closure, so the schemas export to other languages. The accepted values do not change.
  - `@okikio/capability/effect/export` adds the contracts `capability.meter.reading.integer` and
    `capability.meter.reading.decimal`, and `meters(definitions)`, which builds one reading contract per meter with its
    own value kind and scale.
- [b4d02394](https://github.com/okikio/utils/commit/b4d02394da6696e1bfa60c2db854a006547f3f4f) Keep valid quantities when an attribute is missing or invalid. Group excess values without overwriting the raw observation. Convert stored integers to exact report values with meter.observation().
- [bf7b0ff7](https://github.com/okikio/utils/commit/bf7b0ff7c1e495d2707582366c8768d0c1d6a359) Declare `value: 'integer'` or `value: 'decimal'` on a meter to keep its readings exact. An integer above 2^53 and every
  decimal travel as base-10 text with `revision: 2`. Use `meter.value()` to read the exact bigint or decimal text. A meter
  without a value kind keeps plain numbers, so stored readings keep their meaning.
- [c2303ea2](https://github.com/okikio/utils/commit/c2303ea2892f9ebb704ca91eed2b79ec283c3551) Declare `attributes` on a meter to give each reading attribute one name, type and cardinality. A missing required
  attribute or a wrong type rejects the reading. Unknown attributes stay and cause one warning. A `low` attribute keeps
  at most `limit` distinct values per hour. Use `meter.readAttributes()` to copy deprecated names to their replacements,
  and `meter.groupAttributes()` to get the attributes a rollup may group by.
- [e017c91a](https://github.com/okikio/utils/commit/e017c91aac1075d706ddbefb2e74356bca059765) Stored contracts now read tolerantly, so a newer writer that adds a field does not break an older reader during a
  rolling deploy. Meter readings and the new `EffectEncodedSchema` keep unknown fields. `placement.StoredSelectionSchema`
  reads saved placement with every rule of `SelectionSchema` but ignores unknown fields, and storage and the executor use
  it. Workflow inspection results drop unknown fields instead of rejecting them. Caller input stays strict.
- [c31fb64c](https://github.com/okikio/utils/commit/c31fb64c180caaf32b2bfc6631818f14a17cb9a0) Usage counters include their original interval and source scope. Use standard.usageBatch() to recover the accepted prefix after a delivery error.
- [5908ef7a](https://github.com/okikio/utils/commit/5908ef7a0a61de94b9b5366ae679df0c0c425a85) Use `@okikio/capability/effect/meter/standard` for the standard usage meters: CPU, memory peak, storage, network, wall
  time and queue wait. `standard.usage()` records one reading per available counter of a `@okikio/runtime/usage` delta.
- Updated dependencies: @okikio/authz (npm)@0.1.0, @okikio/collection (npm)@0.1.0, @okikio/context (npm)@0.1.0, @okikio/dispose (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/env (npm)@0.1.0, @okikio/runtime (npm)@0.1.0, @okikio/scheduler (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/telemetry (npm)@0.1.0, @okikio/workflow (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/env (npm)@0.0.1-beta.2, @okikio/runtime (npm)@0.0.1-beta.2, @okikio/scheduler (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2, @okikio/workflow (npm)@0.1.0-beta.1

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.0.1-beta.1, @okikio/collection (npm)@0.0.1-beta.1, @okikio/context (npm)@0.0.1-beta.1, @okikio/env (npm)@0.0.1-beta.1, @okikio/runtime (npm)@0.0.1-beta.1, @okikio/scheduler (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/telemetry (npm)@0.0.1-beta.1, @okikio/workflow (npm)@0.1.0-beta

## 0.0.1-beta — 2026-12-13

### Patch changes

- [4c8261e](https://github.com/okikio/utils/commit/4c8261eb36614aefd2453aba5078e8aa2e9d45af) Export the integer and decimal meter kinds as portable contracts.

  - `@okikio/schema/contract` adds the named rule `integer-string` and its reader `integer()`. The rule `decimal-string`
    accepts the optional limits `digits` (all digits) and `scale` (digits after the point), as in
    `contract.decimal({ digits: 38, scale: 2 })`.
  - `@okikio/capability/effect/meter/schema` checks integer and decimal values with these named rules instead of a
    pattern and a closure, so the schemas export to other languages. The accepted values do not change.
  - `@okikio/capability/effect/export` adds the contracts `capability.meter.reading.integer` and
    `capability.meter.reading.decimal`, and `meters(definitions)`, which builds one reading contract per meter with its
    own value kind and scale.
- [659e8f4](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [e017c91](https://github.com/okikio/utils/commit/e017c91aac1075d706ddbefb2e74356bca059765) Stored contracts now read tolerantly, so a newer writer that adds a field does not break an older reader during a
  rolling deploy. Meter readings and the new `EffectEncodedSchema` keep unknown fields. `placement.StoredSelectionSchema`
  reads saved placement with every rule of `SelectionSchema` but ignores unknown fields, and storage and the executor use
  it. Workflow inspection results drop unknown fields instead of rejecting them. Caller input stays strict.
- [bf7b0ff](https://github.com/okikio/utils/commit/bf7b0ff7c1e495d2707582366c8768d0c1d6a359) Declare `value: 'integer'` or `value: 'decimal'` on a meter to keep its readings exact. An integer above 2^53 and every
  decimal travel as base-10 text with `revision: 2`. Use `meter.value()` to read the exact bigint or decimal text. A meter
  without a value kind keeps plain numbers, so stored readings keep their meaning.
- [ea5228e](https://github.com/okikio/utils/commit/ea5228e8b990585ac6b8aa7b8516a8912fdb3768) Use `@okikio/capability/effect/export` to export portable contracts for other languages: the effect envelope, the
  meter reading and the session reference and policy. `effects(definitions)` builds one envelope contract per effect. The
  meter timestamp now uses the named rule `rfc3339-instant`, which accepts and rejects the same values as before. The
  session policy default of `maximumBorrows` is now the constant `1`, so other languages apply the same default.
- Publish the first test release on npm and JSR.
- [c31fb64](https://github.com/okikio/utils/commit/c31fb64c180caaf32b2bfc6631818f14a17cb9a0) Usage counters include their original interval and source scope. Use standard.usageBatch() to recover the accepted prefix after a delivery error.
- [c2303ea](https://github.com/okikio/utils/commit/c2303ea2892f9ebb704ca91eed2b79ec283c3551) Declare `attributes` on a meter to give each reading attribute one name, type and cardinality. A missing required
  attribute or a wrong type rejects the reading. Unknown attributes stay and cause one warning. A `low` attribute keeps
  at most `limit` distinct values per hour. Use `meter.readAttributes()` to copy deprecated names to their replacements,
  and `meter.groupAttributes()` to get the attributes a rollup may group by.
- [b4d0239](https://github.com/okikio/utils/commit/b4d02394da6696e1bfa60c2db854a006547f3f4f) Keep valid quantities when an attribute is missing or invalid. Group excess values without overwriting the raw observation. Convert stored integers to exact report values with meter.observation().
- [5908ef7](https://github.com/okikio/utils/commit/5908ef7a0a61de94b9b5366ae679df0c0c425a85) Use `@okikio/capability/effect/meter/standard` for the standard usage meters: CPU, memory peak, storage, network, wall
  time and queue wait. `standard.usage()` records one reading per available counter of a `@okikio/runtime/usage` delta.
- Updated dependencies: @okikio/authz (npm)@0.0.1-beta, @okikio/collection (npm)@0.0.1-beta, @okikio/context (npm)@0.0.1-beta, @okikio/dispose (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/env (npm)@0.0.1-beta, @okikio/runtime (npm)@0.0.1-beta, @okikio/scheduler (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/telemetry (npm)@0.0.1-beta, @okikio/workflow (npm)@0.0.1-beta

## Internal milestone 1.0.0 — 2026-11-07

### Major changes

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Consolidate 37 utility packages into 27 with shared contracts and explicit subpaths. Capability owns effects,
  requirements, resilience and resources; Collection owns catalogs and records; Scheduler owns capacity, concurrency and
  queues. Result owns failure and fault APIs. Format owns CSV and Sitemap. Runtime replaces Deno, Storage replaces
  Postgres, and Worker owns thread and process protocols. Consumers must update package dependencies and imports.

  Use native Schema builders and explicit codecs for application-to-wire conversions across failures, effects, workflows,
  HTTP and storage. Keep Zod as an optional adapter. Preserve exact catalog selections and truthful record enumeration.
  Expand Input for structural browser mocks and native browser types. Support richer duration inputs and explicit clock
  ownership.

  Add bounded PostgreSQL queues with shared admission, deduplication, leased claims, expiry fencing, retry and retention.
  Join cancellation and cleanup work, roll back failed codec operations, preserve stream cleanup outcomes, and retain
  progress and instrumentation without giving observers authority over completed work.
- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Move entitlement checks to authz/entitlement, usage recording to capability/effect/meter, and codecs to schema/codec.
  Retire the three standalone packages and their old umbrella paths. Entitlement checks retain trusted definitions,
  ordered policy batches, denial errors, and limits from the import scenario.

  Use env.define() and resource.document() instead of their redundant aliases. Share cancellation observation and snapshot
  validation across worker transports. See docs/maintenance/04-consolidation.md for migration steps and ownership limits.

### Minor changes

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Introduced the first shared Okikio utility release, reconciling duplicate implementations and regression fixes from the
  existing utility trees into one maintained source.
- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Request activities and child workflows through context triggers, including background acceptance through effects. Add
  standard latest-value progress reports, direct typed resource definitions, and durable cleanup registrations. Reuse
  process and thread providers for saved activity execution. Cover service integration, worker crashes, cleanup,
  cancellation, and operator repair with PostgreSQL container scenarios.

### Patch changes

- Updated dependencies: @okikio/authz@0.1.0, @okikio/collection@1.0.0, @okikio/context@1.0.0, @okikio/dispose@0.1.0, @okikio/duration@0.1.0, @okikio/env@1.0.0, @okikio/scheduler@1.0.0, @okikio/schema@1.0.0, @okikio/telemetry@0.1.0
