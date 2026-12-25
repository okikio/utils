# @okikio/hono

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.2.1, @okikio/http (npm)@0.1.5, @okikio/server (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.2.0, @okikio/http (npm)@0.1.4, @okikio/server (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.1.3, @okikio/http (npm)@0.1.3, @okikio/server (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.1.2, @okikio/http (npm)@0.1.2, @okikio/server (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/capability (npm)@0.1.1, @okikio/http (npm)@0.1.1, @okikio/server (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [c65f735e](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- Publish the first test release on npm and JSR.
- Updated dependencies: @okikio/capability (npm)@0.1.0, @okikio/http (npm)@0.1.0, @okikio/server (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.0.1-beta.2, @okikio/http (npm)@0.0.1-beta.2, @okikio/server (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.0.1-beta.1, @okikio/http (npm)@0.0.1-beta.1, @okikio/server (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- [c65f735](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- Publish the first test release on npm and JSR.
- Updated dependencies: @okikio/capability (npm)@0.0.1-beta, @okikio/http (npm)@0.0.1-beta, @okikio/server (npm)@0.0.1-beta

## Internal milestone 0.1.0 — 2026-11-07

### Minor changes

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Introduced the first shared Okikio utility release, reconciling duplicate implementations and regression fixes from the
  existing utility trees into one maintained source.

### Patch changes

- Updated dependencies: @okikio/capability@1.0.0, @okikio/http@1.0.0, @okikio/server@1.0.0
