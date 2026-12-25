# @okikio/pool

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.5, @okikio/telemetry (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.4, @okikio/telemetry (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [1e3bdb9b](https://github.com/okikio/utils/commit/1e3bdb9b661a596c3b4e1c5a2e9c18ed78640ec0) Explain public utility calls with concrete inputs, outputs, and cleanup. Ship operation skills for Schema, Format, and Context.
- Updated dependencies: @okikio/context (npm)@0.1.3, @okikio/telemetry (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.1.2, @okikio/telemetry (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/context (npm)@0.1.1, @okikio/dispose (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/telemetry (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- Publish the first test release on npm and JSR.
- Updated dependencies: @okikio/context (npm)@0.1.0, @okikio/dispose (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/telemetry (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/context (npm)@0.0.1-beta.1, @okikio/telemetry (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- Publish the first test release on npm and JSR.
- Updated dependencies: @okikio/context (npm)@0.0.1-beta, @okikio/dispose (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/telemetry (npm)@0.0.1-beta

## Internal milestone 0.1.0 — 2026-11-07

### Minor changes

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Introduced the first shared Okikio utility release, reconciling duplicate implementations and regression fixes from the
  existing utility trees into one maintained source.

### Patch changes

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
- Updated dependencies: @okikio/context@1.0.0, @okikio/dispose@0.1.0, @okikio/duration@0.1.0, @okikio/telemetry@0.1.0
