# @okikio/query

## 0.2.1 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.5, @okikio/hash (npm)@0.1.5, @okikio/schema (npm)@0.1.5

## 0.2.0 — 2026-12-22

### Minor changes

- [896bc505](https://github.com/okikio/utils/commit/896bc505c6deaf4a580544c27492be9a8e2dca1e) Add typed query selections that preserve missing values, meter archives that retain their saved definitions, and bounded reports over measured observations. The Utils umbrella exposes the focused entry points.

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.4, @okikio/hash (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/sql (npm)@0.1.3

## 0.1.3 — 2026-12-18

### Patch changes

- [1e3bdb9b](https://github.com/okikio/utils/commit/1e3bdb9b661a596c3b4e1c5a2e9c18ed78640ec0) Explain public utility calls with concrete inputs, outputs, and cleanup. Ship operation skills for Schema, Format, and Context.
- [2e0fbec1](https://github.com/okikio/utils/commit/2e0fbec16e9084c41d2efb9d43ae56cc81dc78d9) Name local Activity runs, requirement checks, HTTP sends, and parent requests explicitly. Keep the earlier names as deprecated aliases and document the replacement operations.
- Updated dependencies: @okikio/collection (npm)@0.1.3, @okikio/hash (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/sql (npm)@0.1.2

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.2, @okikio/hash (npm)@0.1.2, @okikio/schema (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/collection (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/hash (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/sql (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [cf17e2da](https://github.com/okikio/utils/commit/cf17e2dad7a18825705e38afb6a46483733381fe) Install the runtime dependencies of Server and Workflow directly. Query uses the SQL dialect for quoted identifiers and numbered parameters. PostgreSQL names over 63 bytes and malformed Unicode now fail before execution.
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
- Publish the first test release on npm and JSR.
- Updated dependencies: @okikio/collection (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/hash (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/sql (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.2, @okikio/hash (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.1, @okikio/hash (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- Publish the first test release on npm and JSR.
- [cf17e2d](https://github.com/okikio/utils/commit/cf17e2dad7a18825705e38afb6a46483733381fe) Install the runtime dependencies of Server and Workflow directly. Query uses the SQL dialect for quoted identifiers and numbered parameters. PostgreSQL names over 63 bytes and malformed Unicode now fail before execution.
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
- Updated dependencies: @okikio/collection (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/hash (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/sql (npm)@0.0.1-beta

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

- [d1f378e](https://github.com/okikio/utils/commit/d1f378e49417fcda06cf6671281e1f0c1f2e669b) Compose filters with and, or, none, nor, nand, binary xor and xnor using the existing bounded expression representation. Preserve all/any aliases, URL encoding and SQL NULL semantics; document repeated exclusive leaf costs.
- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Introduced the first shared Okikio utility release, reconciling duplicate implementations and regression fixes from the
  existing utility trees into one maintained source.

### Patch changes

- [92873c6](https://github.com/okikio/utils/commit/92873c6e7182fce275a225701ed78d51122a90ac) Preserve authored AND groups and child order in encoded URLs. Return structured validation issues when implicit AND exceeds filter depth or sibling limits.
- Updated dependencies: @okikio/collection@1.0.0, @okikio/duration@0.1.0, @okikio/hash@0.1.0, @okikio/schema@1.0.0
