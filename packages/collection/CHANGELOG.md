# @okikio/collection

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/schema (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/schema (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/schema (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/schema (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/schema (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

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
- [659e8f43](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [7167f617](https://github.com/okikio/utils/commit/7167f6172d531d5d53c9cbb1b071248a182ad935) Remove quadratic work found by benchmarking every package. The memory queue and the memory activity dispatch built a set of every live claim id for each new claim, and scanned every item for expired claims on each claim, completion and renewal. They now keep the live ids in a set and skip the expiry scan until the earliest claim can expire, and dispatch counts unfinished items instead of scanning them on admission. Adding, claiming and completing 1,000 items drops from 47.6 to 1.2 ms in the queue and from 51.6 to 8.4 ms in dispatch, on Bun. A queue claim of one item now finds it in one pass. `record.map`, `filter` and `omit` write their frozen result directly instead of through `fromEntries` (6 to 11 times faster), and record and JSON-copy validation read one property descriptor at a time instead of building them all at once (about twice as fast for JSON copies in V8). Behavior and error messages are unchanged.
- Updated dependencies: @okikio/schema (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/schema (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/schema (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- [659e8f4](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- Publish the first test release on npm and JSR.
- [7167f61](https://github.com/okikio/utils/commit/7167f6172d531d5d53c9cbb1b071248a182ad935) Remove quadratic work found by benchmarking every package. The memory queue and the memory activity dispatch built a set of every live claim id for each new claim, and scanned every item for expired claims on each claim, completion and renewal. They now keep the live ids in a set and skip the expiry scan until the earliest claim can expire, and dispatch counts unfinished items instead of scanning them on admission. Adding, claiming and completing 1,000 items drops from 47.6 to 1.2 ms in the queue and from 51.6 to 8.4 ms in dispatch, on Bun. A queue claim of one item now finds it in one pass. `record.map`, `filter` and `omit` write their frozen result directly instead of through `fromEntries` (6 to 11 times faster), and record and JSON-copy validation read one property descriptor at a time instead of building them all at once (about twice as fast for JSON copies in V8). Behavior and error messages are unchanged.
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
- Updated dependencies: @okikio/schema (npm)@0.0.1-beta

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
