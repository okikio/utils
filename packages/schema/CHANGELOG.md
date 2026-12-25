# @okikio/schema

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.5, @okikio/hono (npm)@0.1.5, @okikio/http (npm)@0.1.5, @okikio/query (npm)@0.2.1, @okikio/server (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.4, @okikio/hono (npm)@0.1.4, @okikio/http (npm)@0.1.4, @okikio/query (npm)@0.2.0, @okikio/server (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [1e3bdb9b](https://github.com/okikio/utils/commit/1e3bdb9b661a596c3b4e1c5a2e9c18ed78640ec0) Explain public utility calls with concrete inputs, outputs, and cleanup. Ship operation skills for Schema, Format, and Context.
- Updated dependencies: @okikio/collection (npm)@0.1.3, @okikio/hono (npm)@0.1.3, @okikio/http (npm)@0.1.3, @okikio/query (npm)@0.1.3, @okikio/server (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.2, @okikio/hono (npm)@0.1.2, @okikio/http (npm)@0.1.2, @okikio/query (npm)@0.1.2, @okikio/server (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/collection (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/hono (npm)@0.1.1, @okikio/http (npm)@0.1.1, @okikio/query (npm)@0.1.1, @okikio/server (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [226601a9](https://github.com/okikio/utils/commit/226601a967eac65a34762ffa5068c9911f7d5e58) `@okikio/schema/contract` exports bundles. `bundle()` writes an index with a SHA-256 digest of the canonical JSON of each
  contract, and `verify()` checks a bundle read back from files. `derive()` builds the cases of a newer writer (an unknown
  field and an unknown open enum value), and `document()` now runs them. `diff()` classifies each change as additive,
  deprecating or breaking.
- [9b7535a8](https://github.com/okikio/utils/commit/9b7535a83989e989146f3120786b560b489ca80c) Use `@okikio/schema/wire` to read stored and wire data without breaking on schema changes. `wire.object()` keeps
  unknown fields. `wire.versioned()` reads every published revision, migrates it to the latest and writes only declared
  fields. `wire.deprecated()` marks a field that is still read but no longer written. The default object policy of
  `@okikio/schema` does not change.
- [99ab878f](https://github.com/okikio/utils/commit/99ab878fa94bb5bb4d54d6089291fa5b747c8d3e) Public names now say what they do, and type names follow one rule: a type inferred from a schema ends in `Type`, and
  an interface for behavior or options uses the plain noun. There are no aliases. Change each call site as listed.

  | Package | Before | After |
  | --- | --- | --- |
  | env | `env.env` | `env.ambient` |
  | result | `result.getOr`, `result.getOrElse` | `result.unwrapOr`, `result.unwrapOrElse` |
  | scheduler | `mapPooledOrdered`, `mapPooledUnordered`, `runBoundedQueue` | `mapOrdered`, `mapUnordered`, `each` |
  | scheduler | `QueueRef` | `QueueReference` |
  | http | `request.DefaultRequestParsingLimits` | `request.DefaultLimits` |
  | http | `response.statusAny` | `response.anyStatus` |
  | query | `expression.inspectExpression` | `expression.inspect` (the root keeps `inspectExpression`) |
  | server | `http.compareRouteSpecificity` | `http.comparePaths` |
  | server | `client.ClientResponseError` | `client.ProtocolError` |
  | server | `CreateOptionsType` | `CreateOptions` |
  | workflow | `ClientType`, `ActivityRefType`, `ControlOptions` | `Client`, `ActivityItemReference`, `ControlOptionsType` |
  | storage | `StoreType` | `Store` |
  | storage | `Inspection`, `InspectionOptions`, `InspectedRun`, `InspectedAttempts`, `InspectedWaits`, `InspectedProgress`, `InspectedHistory`, `InspectedQueue`, `InspectedHosts` | the same names with `Type` |
  | worker | `SupervisorType`, `GenerationType`, `UnavailableError` | `Supervisor`, `Generation`, `RefusedError` |
  | input | `WalkOptionsType`, `SelectOptionsType`, `AttemptOptionsType`, `MappingOptionsType`, `EditOptionsType` | the same names without `Type` |
  | collection | `StringifyOptionsType` | `StringifyOptions` |
  | schema | `RecursionOptionsType` | `RecursionOptions` |
  | hash | `HasherType`, `SignerType` | `Hasher`, `Signer` |

  `@okikio/utils` re-exports each package, so the same renames apply to its subpaths.

  ```ts
  import * as result from '@okikio/result';
  import { mapOrdered } from '@okikio/scheduler/concurrency';

  const value = result.unwrapOr(result.fail('missing'), 'default');
  for await (const length of mapOrdered({ items: ['a', 'bb'], map: async (text) => text.length, concurrency: 2 })) {
      console.log(value, length);
  }
  ```
- [56d6c216](https://github.com/okikio/utils/commit/56d6c21692ae98c338812a688649b39e665c6245) Reject sparse arrays, undefined values and accessor properties before signing a contract digest.
- [3e3f6522](https://github.com/okikio/utils/commit/3e3f652242f99e0b776ce9bb489d72f45bd55d96) Keep migration steps and exported schemas consistent when the caller later edits its revision entries.
- [c65f735e](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- Publish the first test release on npm and JSR.
- [4c8261eb](https://github.com/okikio/utils/commit/4c8261eb36614aefd2453aba5078e8aa2e9d45af) Export the integer and decimal meter kinds as portable contracts.

  - `@okikio/schema/contract` adds the named rule `integer-string` and its reader `integer()`. The rule `decimal-string`
    accepts the optional limits `digits` (all digits) and `scale` (digits after the point), as in
    `contract.decimal({ digits: 38, scale: 2 })`.
  - `@okikio/capability/effect/meter/schema` checks integer and decimal values with these named rules instead of a
    pattern and a closure, so the schemas export to other languages. The accepted values do not change.
  - `@okikio/capability/effect/export` adds the contracts `capability.meter.reading.integer` and
    `capability.meter.reading.decimal`, and `meters(definitions)`, which builds one reading contract per meter with its
    own value kind and scale.
- [29168459](https://github.com/okikio/utils/commit/2916845908e31fcf765bb15ea3e7daa7b4ef1a5f) Project JSON Schema for objects, arrays and nullable codecs in both directions. Optional object fields can be absent. Unsupported child conversions still fail explicitly.
- [cc0ebb0f](https://github.com/okikio/utils/commit/cc0ebb0fc60c127499618e9f9614d2af7e8dd6ec) Use `@okikio/schema/contract` to export a schema as a portable contract. `define()` names a schema with an id and a
  major version and adds limits and shared cases. The `portable` profile fails the export at a closure default, a refine,
  a transform, a guard or `unknown()`. Named rules (`instant()`, `safeInteger()`, `decimal()`, `length()`, `json()` and
  `open()`) replace those closures. `schema.defaults()` also accepts a constant JSON value, which the input projection
  carries as `default`.
- Updated dependencies: @okikio/collection (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/hono (npm)@0.1.0, @okikio/http (npm)@0.1.0, @okikio/query (npm)@0.1.0, @okikio/server (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.2, @okikio/hono (npm)@0.0.1-beta.2, @okikio/http (npm)@0.0.1-beta.2, @okikio/query (npm)@0.0.1-beta.2, @okikio/server (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.1, @okikio/hono (npm)@0.0.1-beta.1, @okikio/http (npm)@0.0.1-beta.1, @okikio/query (npm)@0.0.1-beta.1, @okikio/server (npm)@0.0.1-beta.1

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
- [9b7535a](https://github.com/okikio/utils/commit/9b7535a83989e989146f3120786b560b489ca80c) Use `@okikio/schema/wire` to read stored and wire data without breaking on schema changes. `wire.object()` keeps
  unknown fields. `wire.versioned()` reads every published revision, migrates it to the latest and writes only declared
  fields. `wire.deprecated()` marks a field that is still read but no longer written. The default object policy of
  `@okikio/schema` does not change.
- [cc0ebb0](https://github.com/okikio/utils/commit/cc0ebb0fc60c127499618e9f9614d2af7e8dd6ec) Use `@okikio/schema/contract` to export a schema as a portable contract. `define()` names a schema with an id and a
  major version and adds limits and shared cases. The `portable` profile fails the export at a closure default, a refine,
  a transform, a guard or `unknown()`. Named rules (`instant()`, `safeInteger()`, `decimal()`, `length()`, `json()` and
  `open()`) replace those closures. `schema.defaults()` also accepts a constant JSON value, which the input projection
  carries as `default`.
- [226601a](https://github.com/okikio/utils/commit/226601a967eac65a34762ffa5068c9911f7d5e58) `@okikio/schema/contract` exports bundles. `bundle()` writes an index with a SHA-256 digest of the canonical JSON of each
  contract, and `verify()` checks a bundle read back from files. `derive()` builds the cases of a newer writer (an unknown
  field and an unknown open enum value), and `document()` now runs them. `diff()` classifies each change as additive,
  deprecating or breaking.
- [3e3f652](https://github.com/okikio/utils/commit/3e3f652242f99e0b776ce9bb489d72f45bd55d96) Keep migration steps and exported schemas consistent when the caller later edits its revision entries.
- [c65f735](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- [56d6c21](https://github.com/okikio/utils/commit/56d6c21692ae98c338812a688649b39e665c6245) Reject sparse arrays, undefined values and accessor properties before signing a contract digest.
- [2916845](https://github.com/okikio/utils/commit/2916845908e31fcf765bb15ea3e7daa7b4ef1a5f) Project JSON Schema for objects, arrays and nullable codecs in both directions. Optional object fields can be absent. Unsupported child conversions still fail explicitly.
- Publish the first test release on npm and JSR.
- [99ab878](https://github.com/okikio/utils/commit/99ab878fa94bb5bb4d54d6089291fa5b747c8d3e) Public names now say what they do, and type names follow one rule: a type inferred from a schema ends in `Type`, and
  an interface for behavior or options uses the plain noun. There are no aliases. Change each call site as listed.

  | Package | Before | After |
  | --- | --- | --- |
  | env | `env.env` | `env.ambient` |
  | result | `result.getOr`, `result.getOrElse` | `result.unwrapOr`, `result.unwrapOrElse` |
  | scheduler | `mapPooledOrdered`, `mapPooledUnordered`, `runBoundedQueue` | `mapOrdered`, `mapUnordered`, `each` |
  | scheduler | `QueueRef` | `QueueReference` |
  | http | `request.DefaultRequestParsingLimits` | `request.DefaultLimits` |
  | http | `response.statusAny` | `response.anyStatus` |
  | query | `expression.inspectExpression` | `expression.inspect` (the root keeps `inspectExpression`) |
  | server | `http.compareRouteSpecificity` | `http.comparePaths` |
  | server | `client.ClientResponseError` | `client.ProtocolError` |
  | server | `CreateOptionsType` | `CreateOptions` |
  | workflow | `ClientType`, `ActivityRefType`, `ControlOptions` | `Client`, `ActivityItemReference`, `ControlOptionsType` |
  | storage | `StoreType` | `Store` |
  | storage | `Inspection`, `InspectionOptions`, `InspectedRun`, `InspectedAttempts`, `InspectedWaits`, `InspectedProgress`, `InspectedHistory`, `InspectedQueue`, `InspectedHosts` | the same names with `Type` |
  | worker | `SupervisorType`, `GenerationType`, `UnavailableError` | `Supervisor`, `Generation`, `RefusedError` |
  | input | `WalkOptionsType`, `SelectOptionsType`, `AttemptOptionsType`, `MappingOptionsType`, `EditOptionsType` | the same names without `Type` |
  | collection | `StringifyOptionsType` | `StringifyOptions` |
  | schema | `RecursionOptionsType` | `RecursionOptions` |
  | hash | `HasherType`, `SignerType` | `Hasher`, `Signer` |

  `@okikio/utils` re-exports each package, so the same renames apply to its subpaths.

  ```ts
  import * as result from '@okikio/result';
  import { mapOrdered } from '@okikio/scheduler/concurrency';

  const value = result.unwrapOr(result.fail('missing'), 'default');
  for await (const length of mapOrdered({ items: ['a', 'bb'], map: async (text) => text.length, concurrency: 2 })) {
      console.log(value, length);
  }
  ```
- Updated dependencies: @okikio/collection (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/hono (npm)@0.0.1-beta, @okikio/http (npm)@0.0.1-beta, @okikio/query (npm)@0.0.1-beta, @okikio/server (npm)@0.0.1-beta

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

### Minor changes

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Introduced the first shared Okikio utility release, reconciling duplicate implementations and regression fixes from the
  existing utility trees into one maintained source.
- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Move entitlement checks to authz/entitlement, usage recording to capability/effect/meter, and codecs to schema/codec.
  Retire the three standalone packages and their old umbrella paths. Entitlement checks retain trusted definitions,
  ordered policy batches, denial errors, and limits from the import scenario.

  Use env.define() and resource.document() instead of their redundant aliases. Share cancellation observation and snapshot
  validation across worker transports. See docs/maintenance/04-consolidation.md for migration steps and ownership limits.

### Patch changes

- Updated dependencies: @okikio/collection@1.0.0, @okikio/duration@0.1.0
