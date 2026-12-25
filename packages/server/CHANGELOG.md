# @okikio/server

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.5, @okikio/capability (npm)@0.2.1, @okikio/collection (npm)@0.1.5, @okikio/context (npm)@0.1.5, @okikio/env (npm)@0.1.5, @okikio/http (npm)@0.1.5, @okikio/query (npm)@0.2.1, @okikio/result (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/streams (npm)@0.1.5, @okikio/telemetry (npm)@0.1.5, @okikio/workflow (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.4, @okikio/capability (npm)@0.2.0, @okikio/collection (npm)@0.1.4, @okikio/context (npm)@0.1.4, @okikio/env (npm)@0.1.4, @okikio/http (npm)@0.1.4, @okikio/query (npm)@0.2.0, @okikio/result (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/streams (npm)@0.1.4, @okikio/telemetry (npm)@0.1.4, @okikio/workflow (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [2e0fbec1](https://github.com/okikio/utils/commit/2e0fbec16e9084c41d2efb9d43ae56cc81dc78d9) Name local Activity runs, requirement checks, HTTP sends, and parent requests explicitly. Keep the earlier names as deprecated aliases and document the replacement operations.
- Updated dependencies: @okikio/authz (npm)@0.1.3, @okikio/capability (npm)@0.1.3, @okikio/collection (npm)@0.1.3, @okikio/context (npm)@0.1.3, @okikio/env (npm)@0.1.3, @okikio/http (npm)@0.1.3, @okikio/query (npm)@0.1.3, @okikio/result (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/streams (npm)@0.1.3, @okikio/telemetry (npm)@0.1.3, @okikio/workflow (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.2, @okikio/capability (npm)@0.1.2, @okikio/collection (npm)@0.1.2, @okikio/context (npm)@0.1.2, @okikio/env (npm)@0.1.2, @okikio/http (npm)@0.1.2, @okikio/query (npm)@0.1.2, @okikio/result (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/streams (npm)@0.1.2, @okikio/telemetry (npm)@0.1.2, @okikio/workflow (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/authz (npm)@0.1.1, @okikio/capability (npm)@0.1.1, @okikio/collection (npm)@0.1.1, @okikio/context (npm)@0.1.1, @okikio/dispose (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/env (npm)@0.1.1, @okikio/http (npm)@0.1.1, @okikio/query (npm)@0.1.1, @okikio/result (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/streams (npm)@0.1.1, @okikio/telemetry (npm)@0.1.1, @okikio/workflow (npm)@0.1.1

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
- [adaef481](https://github.com/okikio/utils/commit/adaef481cba7c378045c42c4cdf03cb8aab7cb84) `service.openapi()` now writes an operation's requirements under the `x-okikio-requirements` extension key. The old
  key named another project. Read the new key in tools that consume the generated document:

  ```ts
  const document = await service.openapi(compiled, { title: 'Widgets', version: '1.0.0' });
  const requirements = document.paths['/widgets/{widgetId}']?.get?.['x-okikio-requirements'];
  ```
- [f2f5e622](https://github.com/okikio/utils/commit/f2f5e622a31f6b0d65529c7631c504a0a85b9750) Move dependencies to their latest releases. Telemetry's optional OpenTelemetry packages move to the 3.1.1 stable line, the 0.301.2 exporters and API 1.10.0; callers that pass their own OpenTelemetry 2.x providers or exporters should upgrade them too. Duration uses `temporal-polyfill` 1.0.8, storage uses `postgres` 4.1.1, and the `@std/async` and `@std/http` floors move to 1.5.1 and 1.1.4.
- [659e8f43](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [6292014e](https://github.com/okikio/utils/commit/6292014ee5015037001f2ed6af9af8ff60104ad7) Cancel unread request bodies when a response completes or the caller aborts before dispatch, and keep stalled reads attached to their request deadline. Preserve the original cancellation reason and leave asynchronous cleanup of borrowed input under caller ownership.
- [47a07146](https://github.com/okikio/utils/commit/47a07146a5bc18484983ff8a1cb0562e1ce16251) Select successful responses by their declared status and media type. Preserve ordinary JSON fields named `meta` and
  `data`; unwrap only an explicit data envelope, a timestamped response or a page. Producers that attach occurrence
  metadata must declare `envelope: 'data'` for clients that read that envelope.

  Response and problem-extension validation failures now throw `ProtocolError` with the observed HTTP status and
  the original cause. Fetch failures and caller cancellation keep their original errors. The installed consumer checks
  cover direct and umbrella imports, the HTTP producer, declared envelopes, timestamps and pages.
- Updated dependencies: @okikio/authz (npm)@0.1.0, @okikio/capability (npm)@0.1.0, @okikio/collection (npm)@0.1.0, @okikio/context (npm)@0.1.0, @okikio/dispose (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/env (npm)@0.1.0, @okikio/http (npm)@0.1.0, @okikio/query (npm)@0.1.0, @okikio/result (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/streams (npm)@0.1.0, @okikio/telemetry (npm)@0.1.0, @okikio/workflow (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.0.1-beta.2, @okikio/capability (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/env (npm)@0.0.1-beta.2, @okikio/http (npm)@0.0.1-beta.2, @okikio/query (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/streams (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2, @okikio/workflow (npm)@0.1.0-beta.1

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.0.1-beta.1, @okikio/capability (npm)@0.0.1-beta.1, @okikio/collection (npm)@0.0.1-beta.1, @okikio/context (npm)@0.0.1-beta.1, @okikio/env (npm)@0.0.1-beta.1, @okikio/http (npm)@0.0.1-beta.1, @okikio/query (npm)@0.0.1-beta.1, @okikio/result (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/streams (npm)@0.0.1-beta.1, @okikio/telemetry (npm)@0.0.1-beta.1, @okikio/workflow (npm)@0.1.0-beta

## 0.0.1-beta — 2026-12-13

### Patch changes

- [659e8f4](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [f2f5e62](https://github.com/okikio/utils/commit/f2f5e622a31f6b0d65529c7631c504a0a85b9750) Move dependencies to their latest releases. Telemetry's optional OpenTelemetry packages move to the 3.1.1 stable line, the 0.301.2 exporters and API 1.10.0; callers that pass their own OpenTelemetry 2.x providers or exporters should upgrade them too. Duration uses `temporal-polyfill` 1.0.8, storage uses `postgres` 4.1.1, and the `@std/async` and `@std/http` floors move to 1.5.1 and 1.1.4.
- [47a0714](https://github.com/okikio/utils/commit/47a07146a5bc18484983ff8a1cb0562e1ce16251) Select successful responses by their declared status and media type. Preserve ordinary JSON fields named `meta` and
  `data`; unwrap only an explicit data envelope, a timestamped response or a page. Producers that attach occurrence
  metadata must declare `envelope: 'data'` for clients that read that envelope.

  Response and problem-extension validation failures now throw `ProtocolError` with the observed HTTP status and
  the original cause. Fetch failures and caller cancellation keep their original errors. The installed consumer checks
  cover direct and umbrella imports, the HTTP producer, declared envelopes, timestamps and pages.
- [6292014](https://github.com/okikio/utils/commit/6292014ee5015037001f2ed6af9af8ff60104ad7) Cancel unread request bodies when a response completes or the caller aborts before dispatch, and keep stalled reads attached to their request deadline. Preserve the original cancellation reason and leave asynchronous cleanup of borrowed input under caller ownership.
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
- [adaef48](https://github.com/okikio/utils/commit/adaef481cba7c378045c42c4cdf03cb8aab7cb84) `service.openapi()` now writes an operation's requirements under the `x-okikio-requirements` extension key. The old
  key named another project. Read the new key in tools that consume the generated document:

  ```ts
  const document = await service.openapi(compiled, { title: 'Widgets', version: '1.0.0' });
  const requirements = document.paths['/widgets/{widgetId}']?.get?.['x-okikio-requirements'];
  ```
- Updated dependencies: @okikio/authz (npm)@0.0.1-beta, @okikio/capability (npm)@0.0.1-beta, @okikio/collection (npm)@0.0.1-beta, @okikio/context (npm)@0.0.1-beta, @okikio/dispose (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/env (npm)@0.0.1-beta, @okikio/http (npm)@0.0.1-beta, @okikio/query (npm)@0.0.1-beta, @okikio/result (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/streams (npm)@0.0.1-beta, @okikio/telemetry (npm)@0.0.1-beta, @okikio/workflow (npm)@0.0.1-beta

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

- Updated dependencies: @okikio/authz@0.1.0, @okikio/capability@1.0.0, @okikio/collection@1.0.0, @okikio/context@1.0.0, @okikio/duration@0.1.0, @okikio/env@1.0.0, @okikio/http@1.0.0, @okikio/query@1.0.0, @okikio/result@1.0.0, @okikio/schema@1.0.0, @okikio/telemetry@0.1.0, @okikio/workflow@1.0.0
