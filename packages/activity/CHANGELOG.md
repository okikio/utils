# @okikio/activity

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.5, @okikio/capability (npm)@0.2.1, @okikio/collection (npm)@0.1.5, @okikio/context (npm)@0.1.5, @okikio/pool (npm)@0.1.5, @okikio/result (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/streams (npm)@0.1.5, @okikio/worker (npm)@0.1.5, @okikio/workflow (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.4, @okikio/capability (npm)@0.2.0, @okikio/collection (npm)@0.1.4, @okikio/context (npm)@0.1.4, @okikio/pool (npm)@0.1.4, @okikio/result (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/streams (npm)@0.1.4, @okikio/worker (npm)@0.1.4, @okikio/workflow (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [2e0fbec1](https://github.com/okikio/utils/commit/2e0fbec16e9084c41d2efb9d43ae56cc81dc78d9) Name local Activity runs, requirement checks, HTTP sends, and parent requests explicitly. Keep the earlier names as deprecated aliases and document the replacement operations.
- Updated dependencies: @okikio/authz (npm)@0.1.3, @okikio/capability (npm)@0.1.3, @okikio/collection (npm)@0.1.3, @okikio/context (npm)@0.1.3, @okikio/pool (npm)@0.1.3, @okikio/result (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/streams (npm)@0.1.3, @okikio/worker (npm)@0.1.3, @okikio/workflow (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.1.2, @okikio/capability (npm)@0.1.2, @okikio/collection (npm)@0.1.2, @okikio/context (npm)@0.1.2, @okikio/pool (npm)@0.1.2, @okikio/result (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/streams (npm)@0.1.2, @okikio/worker (npm)@0.1.2, @okikio/workflow (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/authz (npm)@0.1.1, @okikio/capability (npm)@0.1.1, @okikio/collection (npm)@0.1.1, @okikio/context (npm)@0.1.1, @okikio/dispose (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/pool (npm)@0.1.1, @okikio/result (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/streams (npm)@0.1.1, @okikio/worker (npm)@0.1.1, @okikio/workflow (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- Publish the first test release on npm and JSR.
- [659e8f43](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- Updated dependencies: @okikio/authz (npm)@0.1.0, @okikio/capability (npm)@0.1.0, @okikio/collection (npm)@0.1.0, @okikio/context (npm)@0.1.0, @okikio/dispose (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/pool (npm)@0.1.0, @okikio/result (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/streams (npm)@0.1.0, @okikio/worker (npm)@0.1.0, @okikio/workflow (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.0.1-beta.2, @okikio/capability (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/pool (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/streams (npm)@0.0.1-beta.2, @okikio/worker (npm)@0.0.1-beta.2, @okikio/workflow (npm)@0.1.0-beta.1

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/authz (npm)@0.0.1-beta.1, @okikio/capability (npm)@0.0.1-beta.1, @okikio/collection (npm)@0.0.1-beta.1, @okikio/context (npm)@0.0.1-beta.1, @okikio/pool (npm)@0.0.1-beta.1, @okikio/result (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/streams (npm)@0.0.1-beta.1, @okikio/worker (npm)@0.0.1-beta.1, @okikio/workflow (npm)@0.1.0-beta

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
- Updated dependencies: @okikio/authz (npm)@0.0.1-beta, @okikio/capability (npm)@0.0.1-beta, @okikio/collection (npm)@0.0.1-beta, @okikio/context (npm)@0.0.1-beta, @okikio/dispose (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/pool (npm)@0.0.1-beta, @okikio/result (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/streams (npm)@0.0.1-beta, @okikio/worker (npm)@0.0.1-beta, @okikio/workflow (npm)@0.0.1-beta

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

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Request activities and child workflows through context triggers, including background acceptance through effects. Add
  standard latest-value progress reports, direct typed resource definitions, and durable cleanup registrations. Reuse
  process and thread providers for saved activity execution. Cover service integration, worker crashes, cleanup,
  cancellation, and operator repair with PostgreSQL container scenarios.
- Updated dependencies: @okikio/authz@0.1.0, @okikio/capability@1.0.0, @okikio/collection@1.0.0, @okikio/context@1.0.0, @okikio/duration@0.1.0, @okikio/pool@0.1.0, @okikio/result@1.0.0, @okikio/schema@1.0.0, @okikio/streams@0.1.0, @okikio/worker@1.0.0, @okikio/workflow@1.0.0
