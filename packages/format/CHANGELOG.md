# @okikio/format

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/streams (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/streams (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- Parse stylesheets and read their referenced resources, custom properties, media features and pseudo-classes
  through the CSS subpath. Import references identify the stylesheet target and keep its first source location.
- Parse robots.txt and match URLs through the new format subpath. Support wildcard precedence and normalized URL
  escapes while retaining the original directives and Sitemap declarations.
- Accept the Google Sitemap 0.84 namespace in lenient complete and streaming parsing. Standards mode still requires
  Sitemap 0.9.
- Publish the first test release on npm and JSR.
- Updated dependencies: @okikio/collection (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/streams (npm)@0.0.1-beta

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

- Updated dependencies: @okikio/collection@1.0.0, @okikio/schema@1.0.0, @okikio/streams@0.1.0
