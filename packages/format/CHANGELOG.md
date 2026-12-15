# @okikio/format

## 0.1.0-beta — 2026-12-15

### Minor changes

- [cfd2557](https://github.com/okikio/utils/commit/cfd25570e4853fb2c08bfbaa877b9fc1bb2f1389) Parse robots.txt and match URLs through the new format subpath. Support wildcard precedence and normalized URL escapes while retaining the original directives and Sitemap declarations.

### Patch changes

- [5d05537](https://github.com/okikio/utils/commit/5d05537ff08d40ab3220cbb5ca137abd7b4fd5cd) Accept the Google Sitemap 0.84 namespace in lenient complete and streaming parsing. Standards mode still requires Sitemap 0.9.
- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/streams (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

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
