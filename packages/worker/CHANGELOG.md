# @okikio/worker

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.5, @okikio/result (npm)@0.1.5, @okikio/runtime (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/telemetry (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.4, @okikio/result (npm)@0.1.4, @okikio/runtime (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/telemetry (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [2e0fbec1](https://github.com/okikio/utils/commit/2e0fbec16e9084c41d2efb9d43ae56cc81dc78d9) Name local Activity runs, requirement checks, HTTP sends, and parent requests explicitly. Keep the earlier names as deprecated aliases and document the replacement operations.
- Updated dependencies: @okikio/context (npm)@0.1.3, @okikio/result (npm)@0.1.3, @okikio/runtime (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/telemetry (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.2, @okikio/result (npm)@0.1.2, @okikio/runtime (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/telemetry (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/context (npm)@0.1.1, @okikio/dispose (npm)@0.1.1, @okikio/result (npm)@0.1.1, @okikio/runtime (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/telemetry (npm)@0.1.1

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
- [0a2772d7](https://github.com/okikio/utils/commit/0a2772d7b6a2d11d40a0a72c14323b17609a83f1) Add `joinTree(timeoutMs)` to process handles from `start()`. It waits, without signalling, until the leader has exited and its POSIX process group is empty, and reports whether that happened in time. `start()` now returns `OwnedProcess`, which extends `Process`, so code that builds its own `Process` is unchanged.
- Updated dependencies: @okikio/context (npm)@0.1.0, @okikio/dispose (npm)@0.1.0, @okikio/result (npm)@0.1.0, @okikio/runtime (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/telemetry (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/runtime (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.0.1-beta.1, @okikio/result (npm)@0.0.1-beta.1, @okikio/runtime (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/telemetry (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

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
- [0a2772d](https://github.com/okikio/utils/commit/0a2772d7b6a2d11d40a0a72c14323b17609a83f1) Add `joinTree(timeoutMs)` to process handles from `start()`. It waits, without signalling, until the leader has exited and its POSIX process group is empty, and reports whether that happened in time. `start()` now returns `OwnedProcess`, which extends `Process`, so code that builds its own `Process` is unchanged.
- Updated dependencies: @okikio/context (npm)@0.0.1-beta, @okikio/dispose (npm)@0.0.1-beta, @okikio/result (npm)@0.0.1-beta, @okikio/runtime (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/telemetry (npm)@0.0.1-beta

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

### Patch changes

- Updated dependencies: @okikio/context@1.0.0, @okikio/dispose@0.1.0, @okikio/result@1.0.0, @okikio/schema@1.0.0, @okikio/telemetry@0.1.0
