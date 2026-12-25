# @okikio/telemetry

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.5, @okikio/pool (npm)@0.1.5, @okikio/result (npm)@0.1.5, @okikio/scheduler (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/server (npm)@0.1.5, @okikio/worker (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.4, @okikio/pool (npm)@0.1.4, @okikio/result (npm)@0.1.4, @okikio/scheduler (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/server (npm)@0.1.4, @okikio/worker (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.3, @okikio/pool (npm)@0.1.3, @okikio/result (npm)@0.1.3, @okikio/scheduler (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/server (npm)@0.1.3, @okikio/worker (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.2, @okikio/pool (npm)@0.1.2, @okikio/result (npm)@0.1.2, @okikio/scheduler (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/server (npm)@0.1.2, @okikio/worker (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/collection (npm)@0.1.1, @okikio/pool (npm)@0.1.1, @okikio/result (npm)@0.1.1, @okikio/scheduler (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/server (npm)@0.1.1, @okikio/worker (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [c65f735e](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- Publish the first test release on npm and JSR.
- [f2f5e622](https://github.com/okikio/utils/commit/f2f5e622a31f6b0d65529c7631c504a0a85b9750) Move dependencies to their latest releases. Telemetry's optional OpenTelemetry packages move to the 3.1.1 stable line, the 0.301.2 exporters and API 1.10.0; callers that pass their own OpenTelemetry 2.x providers or exporters should upgrade them too. Duration uses `temporal-polyfill` 1.0.8, storage uses `postgres` 4.1.1, and the `@std/async` and `@std/http` floors move to 1.5.1 and 1.1.4.
- [659e8f43](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- Install the Node collector with strict npm peer checks. LogTape records now use the collection's OpenTelemetry
  provider directly. If you filter by instrumentation scope, select `@okikio/telemetry` for these logs.
- [e7700822](https://github.com/okikio/utils/commit/e7700822a605b5a246c25f02b3da1caf611944ca) Use `@okikio/telemetry/progress` to report progress as telemetry. `report()` sends a progress event, `stage()` opens a
  span per stage so a trace keeps the order of stages, and `latest()` keeps only the newest snapshot per run and job
  under a byte budget.
- Updated dependencies: @okikio/collection (npm)@0.1.0, @okikio/pool (npm)@0.1.0, @okikio/result (npm)@0.1.0, @okikio/scheduler (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/server (npm)@0.1.0, @okikio/worker (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.2, @okikio/pool (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/scheduler (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/server (npm)@0.0.1-beta.2, @okikio/worker (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.1, @okikio/pool (npm)@0.0.1-beta.1, @okikio/result (npm)@0.0.1-beta.1, @okikio/scheduler (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/server (npm)@0.0.1-beta.1, @okikio/worker (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- Install the Node collector with strict npm peer checks. LogTape records now use the collection's OpenTelemetry
  provider directly. If you filter by instrumentation scope, select `@okikio/telemetry` for these logs.
- [659e8f4](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [f2f5e62](https://github.com/okikio/utils/commit/f2f5e622a31f6b0d65529c7631c504a0a85b9750) Move dependencies to their latest releases. Telemetry's optional OpenTelemetry packages move to the 3.1.1 stable line, the 0.301.2 exporters and API 1.10.0; callers that pass their own OpenTelemetry 2.x providers or exporters should upgrade them too. Duration uses `temporal-polyfill` 1.0.8, storage uses `postgres` 4.1.1, and the `@std/async` and `@std/http` floors move to 1.5.1 and 1.1.4.
- [c65f735](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- Publish the first test release on npm and JSR.
- [e770082](https://github.com/okikio/utils/commit/e7700822a605b5a246c25f02b3da1caf611944ca) Use `@okikio/telemetry/progress` to report progress as telemetry. `report()` sends a progress event, `stage()` opens a
  span per stage so a trace keeps the order of stages, and `latest()` keeps only the newest snapshot per run and job
  under a byte budget.
- Updated dependencies: @okikio/collection (npm)@0.0.1-beta, @okikio/pool (npm)@0.0.1-beta, @okikio/result (npm)@0.0.1-beta, @okikio/scheduler (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/server (npm)@0.0.1-beta, @okikio/worker (npm)@0.0.1-beta

## Internal milestone 0.1.0 — 2026-11-07

### Minor changes

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Introduced the first shared Okikio utility release, reconciling duplicate implementations and regression fixes from the
  existing utility trees into one maintained source.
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

### Patch changes

- Updated dependencies: @okikio/collection@1.0.0, @okikio/pool@0.1.0, @okikio/result@1.0.0, @okikio/scheduler@1.0.0, @okikio/schema@1.0.0, @okikio/server@1.0.0, @okikio/worker@1.0.0
