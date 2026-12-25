# @okikio/format

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/streams (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/streams (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [1e3bdb9b](https://github.com/okikio/utils/commit/1e3bdb9b661a596c3b4e1c5a2e9c18ed78640ec0) Explain public utility calls with concrete inputs, outputs, and cleanup. Ship operation skills for Schema, Format, and Context.
- Updated dependencies: @okikio/collection (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/streams (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/streams (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/collection (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/streams (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [cfd25570](https://github.com/okikio/utils/commit/cfd25570e4853fb2c08bfbaa877b9fc1bb2f1389) Parse robots.txt and match URLs through the new format subpath. Support wildcard precedence and normalized URL escapes while retaining the original directives and Sitemap declarations.
- [5d05537f](https://github.com/okikio/utils/commit/5d05537ff08d40ab3220cbb5ca137abd7b4fd5cd) Accept the Google Sitemap 0.84 namespace in lenient complete and streaming parsing. Standards mode still requires Sitemap 0.9.
- Publish the first test release on npm and JSR.
- Parse stylesheets and read their referenced resources, custom properties, media features and pseudo-classes through the CSS subpath. Import references identify the stylesheet target and keep its first source location.
- Updated dependencies: @okikio/collection (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/streams (npm)@0.1.0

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
