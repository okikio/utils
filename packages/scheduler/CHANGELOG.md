# @okikio/scheduler

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.5, @okikio/context (npm)@0.1.5, @okikio/result (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/telemetry (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.4, @okikio/context (npm)@0.1.4, @okikio/result (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/telemetry (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.3, @okikio/context (npm)@0.1.3, @okikio/result (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/telemetry (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.1.2, @okikio/context (npm)@0.1.2, @okikio/result (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/telemetry (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/collection (npm)@0.1.1, @okikio/context (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/result (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/telemetry (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [cec582e1](https://github.com/okikio/utils/commit/cec582e1b2179d17e764f590b8cc7f58ba3a1334) Skip rate timers for requests that need a lease release or a policy change. Recompute the next due time when the queue changes.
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
- [429baa77](https://github.com/okikio/utils/commit/429baa77a60f5509c3eb4f98fbe92fad77b8a531) The PostgreSQL workflow store now claims jobs in fair order. Jobs wait in leaves of a scope tree, and each claim walks
  that tree by stride passes, so one tenant that queued 10,000 jobs does not make another tenant's one job wait behind
  them. Jobs of a scope that also has child scopes run as one more child of that scope. A leaf whose jobs a host cannot
  take now is passed over for the rest of the batch. Every 16th pick takes the oldest job that waited longer than 60 s,
  whatever its scope; set `open({ fairness: { every, ageLimitMs } })` to change this. A settled job's charge moves toward
  the time it really ran, and a lost claim whose job is ready again returns its charge.

  `@okikio/scheduler/fair` keeps its passes as whole numbers and exports `step()`, `hash()`, `Stride`, `Weight`, `Self`,
  `cost()`, `correct()`, `average()`, `Scale` and `DefaultDemand`, so a store can compute the same order.
- [c65f735e](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- Publish the first test release on npm and JSR.
- [f2f5e622](https://github.com/okikio/utils/commit/f2f5e622a31f6b0d65529c7631c504a0a85b9750) Move dependencies to their latest releases. Telemetry's optional OpenTelemetry packages move to the 3.1.1 stable line, the 0.301.2 exporters and API 1.10.0; callers that pass their own OpenTelemetry 2.x providers or exporters should upgrade them too. Duration uses `temporal-polyfill` 1.0.8, storage uses `postgres` 4.1.1, and the `@std/async` and `@std/http` floors move to 1.5.1 and 1.1.4.
- [c3f63675](https://github.com/okikio/utils/commit/c3f6367594483c79bef417022012845c1595a622) Add `@okikio/scheduler/fair`, an in-memory hierarchical fair scheduler. Work is grouped by a `/` scope such as
  `acme/sales`, and every prefix is a tenant that gets a share by weight among its siblings with work waiting. It has
  priority bands 1 to 5 (weighted 64:16:4:2:1, or strict with promotion), a `topBand` per scope, `maxActive`, GCRA rates,
  floor and ceiling shares, limits that descendants inherit, shared constraint keys, dominant-share costs with a settle
  correction, continue-first work, lanes, an age sweep, and `explain()`, which names what holds an item back.
  `parseScope()` is the one parser of scope paths.
- [25ad884f](https://github.com/okikio/utils/commit/25ad884f34ff4740c91b66ec33994807ab55fe40) Add `@okikio/scheduler/capacity/fair`, a capacity pool that serves waiting requests by `/` scope with the fair
  scheduler instead of in arrival order. A tenant that asks for many leases no longer makes other tenants wait behind
  all of them. Requests stay atomic, impossible requests fail before they wait, and cancellation removes a waiter.
  Scopes take weights, priority bands, `maxActive` and rate limits, and requests can name shared constraint keys.
- [7167f617](https://github.com/okikio/utils/commit/7167f6172d531d5d53c9cbb1b071248a182ad935) Remove quadratic work found by benchmarking every package. The memory queue and the memory activity dispatch built a set of every live claim id for each new claim, and scanned every item for expired claims on each claim, completion and renewal. They now keep the live ids in a set and skip the expiry scan until the earliest claim can expire, and dispatch counts unfinished items instead of scanning them on admission. Adding, claiming and completing 1,000 items drops from 47.6 to 1.2 ms in the queue and from 51.6 to 8.4 ms in dispatch, on Bun. A queue claim of one item now finds it in one pass. `record.map`, `filter` and `omit` write their frozen result directly instead of through `fromEntries` (6 to 11 times faster), and record and JSON-copy validation read one property descriptor at a time instead of building them all at once (about twice as fast for JSON copies in V8). Behavior and error messages are unchanged.
- Updated dependencies: @okikio/collection (npm)@0.1.0, @okikio/context (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/result (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/telemetry (npm)@0.1.0

## 0.0.1-beta.2 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2

## 0.0.1-beta.1 — 2026-12-16

### Patch changes

- Updated dependencies: @okikio/collection (npm)@0.0.1-beta.1, @okikio/context (npm)@0.0.1-beta.1, @okikio/result (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/telemetry (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- [25ad884](https://github.com/okikio/utils/commit/25ad884f34ff4740c91b66ec33994807ab55fe40) Add `@okikio/scheduler/capacity/fair`, a capacity pool that serves waiting requests by `/` scope with the fair
  scheduler instead of in arrival order. A tenant that asks for many leases no longer makes other tenants wait behind
  all of them. Requests stay atomic, impossible requests fail before they wait, and cancellation removes a waiter.
  Scopes take weights, priority bands, `maxActive` and rate limits, and requests can name shared constraint keys.
- [f2f5e62](https://github.com/okikio/utils/commit/f2f5e622a31f6b0d65529c7631c504a0a85b9750) Move dependencies to their latest releases. Telemetry's optional OpenTelemetry packages move to the 3.1.1 stable line, the 0.301.2 exporters and API 1.10.0; callers that pass their own OpenTelemetry 2.x providers or exporters should upgrade them too. Duration uses `temporal-polyfill` 1.0.8, storage uses `postgres` 4.1.1, and the `@std/async` and `@std/http` floors move to 1.5.1 and 1.1.4.
- [cec582e](https://github.com/okikio/utils/commit/cec582e1b2179d17e764f590b8cc7f58ba3a1334) Skip rate timers for requests that need a lease release or a policy change. Recompute the next due time when the queue changes.
- [c65f735](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- [429baa7](https://github.com/okikio/utils/commit/429baa77a60f5509c3eb4f98fbe92fad77b8a531) The PostgreSQL workflow store now claims jobs in fair order. Jobs wait in leaves of a scope tree, and each claim walks
  that tree by stride passes, so one tenant that queued 10,000 jobs does not make another tenant's one job wait behind
  them. Jobs of a scope that also has child scopes run as one more child of that scope. A leaf whose jobs a host cannot
  take now is passed over for the rest of the batch. Every 16th pick takes the oldest job that waited longer than 60 s,
  whatever its scope; set `open({ fairness: { every, ageLimitMs } })` to change this. A settled job's charge moves toward
  the time it really ran, and a lost claim whose job is ready again returns its charge.

  `@okikio/scheduler/fair` keeps its passes as whole numbers and exports `step()`, `hash()`, `Stride`, `Weight`, `Self`,
  `cost()`, `correct()`, `average()`, `Scale` and `DefaultDemand`, so a store can compute the same order.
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
- [c3f6367](https://github.com/okikio/utils/commit/c3f6367594483c79bef417022012845c1595a622) Add `@okikio/scheduler/fair`, an in-memory hierarchical fair scheduler. Work is grouped by a `/` scope such as
  `acme/sales`, and every prefix is a tenant that gets a share by weight among its siblings with work waiting. It has
  priority bands 1 to 5 (weighted 64:16:4:2:1, or strict with promotion), a `topBand` per scope, `maxActive`, GCRA rates,
  floor and ceiling shares, limits that descendants inherit, shared constraint keys, dominant-share costs with a settle
  correction, continue-first work, lanes, an age sweep, and `explain()`, which names what holds an item back.
  `parseScope()` is the one parser of scope paths.
- Updated dependencies: @okikio/collection (npm)@0.0.1-beta, @okikio/context (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/result (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/telemetry (npm)@0.0.1-beta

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

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Bounded queue, ordered mapping, and unordered mapping now retain the exact first mapper failure after cancelling and
  joining admitted siblings. A mapper that throws `undefined` previously rejected with the native abort `DOMException`; it
  now rejects with `undefined`. Null, string, object, and Error failures retain their original values and identity. No
  caller API changes are required.

  Ordered mapping now joins admitted work even when closing the input iterator fails. When operation and source cleanup
  both fail, an `AggregateError` retains both values in that order and keeps the operation failure as its `cause`. A
  source cleanup failure alone is rethrown unchanged.
- Updated dependencies: @okikio/collection@1.0.0, @okikio/context@1.0.0, @okikio/duration@0.1.0, @okikio/result@1.0.0, @okikio/schema@1.0.0, @okikio/telemetry@0.1.0
