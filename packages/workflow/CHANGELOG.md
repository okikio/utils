# @okikio/workflow

## 0.1.5 — 2026-12-25

### Patch changes

- Updated dependencies: @okikio/activity (npm)@0.1.5, @okikio/authz (npm)@0.1.5, @okikio/capability (npm)@0.2.1, @okikio/collection (npm)@0.1.5, @okikio/context (npm)@0.1.5, @okikio/result (npm)@0.1.5, @okikio/scheduler (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/task (npm)@0.1.5, @okikio/telemetry (npm)@0.1.5

## 0.1.4 — 2026-12-22

### Patch changes

- Updated dependencies: @okikio/activity (npm)@0.1.4, @okikio/authz (npm)@0.1.4, @okikio/capability (npm)@0.2.0, @okikio/collection (npm)@0.1.4, @okikio/context (npm)@0.1.4, @okikio/result (npm)@0.1.4, @okikio/scheduler (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/task (npm)@0.1.4, @okikio/telemetry (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [1e3bdb9b](https://github.com/okikio/utils/commit/1e3bdb9b661a596c3b4e1c5a2e9c18ed78640ec0) Explain public utility calls with concrete inputs, outputs, and cleanup. Ship operation skills for Schema, Format, and Context.
- [2e0fbec1](https://github.com/okikio/utils/commit/2e0fbec16e9084c41d2efb9d43ae56cc81dc78d9) Name local Activity runs, requirement checks, HTTP sends, and parent requests explicitly. Keep the earlier names as deprecated aliases and document the replacement operations.
- Updated dependencies: @okikio/activity (npm)@0.1.3, @okikio/authz (npm)@0.1.3, @okikio/capability (npm)@0.1.3, @okikio/collection (npm)@0.1.3, @okikio/context (npm)@0.1.3, @okikio/result (npm)@0.1.3, @okikio/scheduler (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/task (npm)@0.1.3, @okikio/telemetry (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/activity (npm)@0.1.2, @okikio/authz (npm)@0.1.2, @okikio/capability (npm)@0.1.2, @okikio/collection (npm)@0.1.2, @okikio/context (npm)@0.1.2, @okikio/result (npm)@0.1.2, @okikio/scheduler (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/task (npm)@0.1.2, @okikio/telemetry (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/activity (npm)@0.1.1, @okikio/authz (npm)@0.1.1, @okikio/capability (npm)@0.1.1, @okikio/collection (npm)@0.1.1, @okikio/context (npm)@0.1.1, @okikio/dispose (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/result (npm)@0.1.1, @okikio/scheduler (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/task (npm)@0.1.1, @okikio/telemetry (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- [fcc56187](https://github.com/okikio/utils/commit/fcc561871925310714d90223de04f488c5b15eae) PostgreSQL workers now leave work queued for a worker that accepts its original policy. Drain workers and migrate
  to schema revision 7 before restarting them. Keep the original policy available until its runs and cleanup finish.

  Workers also avoid exceeding the JavaScript argument limit when one scope contains many sibling queues.
- [041ee9ea](https://github.com/okikio/utils/commit/041ee9eaf3d5d530ebe99e05711c9d3f8b7d781f) Add typed durable actors with a PostgreSQL store. Submit ordered commands by actor address, run short synchronous
  turns, and recover committed replies by ticket after a worker is replaced. The store commits each reply with the new
  state and rejects expired or replaced claims.

  Actor turns can also arm, replace or cancel a one-shot alarm. PostgreSQL gives due alarms durable mailbox positions
  ahead of new commands and preserves those positions across worker replacement.

  Actor turns can stage typed effects in the transactional outbox. PostgreSQL operators can compact finished receipts
  without re-admitting old commands, and retry or skip an exact blocked head with a durable audit record.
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
- [c65f735e](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- [521335ac](https://github.com/okikio/utils/commit/521335ac64d372cc375876de4b2c12bee72dac04) Use `controls: 'verify'` in `replay.check()` to check saved steps inside successful parallel and mapped branches.
  The check rejects an opaque race, retry or unsuccessful control. The default still returns saved control results.
  Local branches now finish their deferred work before returning or starting the next retry attempt.
- Publish the first test release on npm and JSR.
- [659e8f43](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [38370a35](https://github.com/okikio/utils/commit/38370a350b311eff41e808cdd000174d6a6464a0) A durable worker now sends activity progress through `@okikio/telemetry/progress`. Each report goes to the trace, and
  only the newest value of each progress effect is saved, before the attempt's result. A rejected progress write is
  counted and no longer fails the activity.
- [f3cff209](https://github.com/okikio/utils/commit/f3cff209d212e332a2de4709af4a81676f28474f) `placement.session()` accepts `borrows`, the session policy's `maximumBorrows`, with the reference's `id`. The
  saved placement then carries `session: { id, borrows }`, and the PostgreSQL workflow store treats the session's
  borrows as capacity: it claims at most `borrows` jobs of one session at one time and passes over the rest until one
  settles, instead of letting the owner refuse them as `busy`. The borrows are `borrow` unit rows of the owner
  `session:<id>` in the `capacity` table, made when a job is saved, so no new migration is needed. A claim never waits
  for a borrow, and the candidate scan leaves out the jobs of a session whose borrows are all held. A placement with a
  `session` requires an exact executor (`on`), and nested placements with different sessions are rejected.
  `@okikio/sql/postgres` adds `fn.concat()`.
- [438cdddc](https://github.com/okikio/utils/commit/438cdddc555251fd44f1e03e2bdc5016bb92dac3) Keep the minimum delay between recovery scans, including after a failed scan or an immediate request for more work.
- [8a17d977](https://github.com/okikio/utils/commit/8a17d97722cd342e0b7e2edc82e30c9ab7c950f9) A full remote engine no longer prevents another engine or local activity from claiming jobs. Reservations cover preflight through cleanup.
- [e017c91a](https://github.com/okikio/utils/commit/e017c91aac1075d706ddbefb2e74356bca059765) Stored contracts now read tolerantly, so a newer writer that adds a field does not break an older reader during a
  rolling deploy. Meter readings and the new `EffectEncodedSchema` keep unknown fields. `placement.StoredSelectionSchema`
  reads saved placement with every rule of `SelectionSchema` but ignores unknown fields, and storage and the executor use
  it. Workflow inspection results drop unknown fields instead of rejecting them. Caller input stays strict.
- [0d264cd4](https://github.com/okikio/utils/commit/0d264cd419c7b3bd48978d04049d8bf4c2a01904) Workers claim up to 16 jobs per transaction through the new optional `ExecutionStore.takeBatch()`, which the
  PostgreSQL store implements. It never takes more than the free slots of the host and its compute ancestors. Host
  renewal and recovery now run on their own timers, so they no longer delay claims. A notification wakes the worker after
  a further 5 ms, so a burst of inserts causes one scan. A PostgreSQL store opened without notifications reports a
  `workflow.notifications` warning notice.
- [4d23adcc](https://github.com/okikio/utils/commit/4d23adcc40fb0013973e563c3506e7ce76ee23ec) A submitted run's `scope` is now a partition path, such as `acme/sales/emea`. The client and the PostgreSQL store
  check it with the same parser and throw `ScopeError` for a value that breaks the path rules. Submissions accept a
  `priority` band from 1 to 5, and a submitted activity accepts `demand` and `constraints`. Activity options in a
  workflow accept a `scope` below the run's scope, a `demand` and `constraints`. None of these options is part of the
  dedupe key or of an instruction digest.

  The PostgreSQL store saves each new job in the fairness tree: its leaf is the run's scope under the requested band,
  lowered to the scope's `top_band` (3 when none is set), and the store saves every tree node from the root to the leaf.
  The new `partition` namespace of `@okikio/workflow` exports the checks. Claims do not use the tree yet.
- [7167f617](https://github.com/okikio/utils/commit/7167f6172d531d5d53c9cbb1b071248a182ad935) Remove quadratic work found by benchmarking every package. The memory queue and the memory activity dispatch built a set of every live claim id for each new claim, and scanned every item for expired claims on each claim, completion and renewal. They now keep the live ids in a set and skip the expiry scan until the earliest claim can expire, and dispatch counts unfinished items instead of scanning them on admission. Adding, claiming and completing 1,000 items drops from 47.6 to 1.2 ms in the queue and from 51.6 to 8.4 ms in dispatch, on Bun. A queue claim of one item now finds it in one pass. `record.map`, `filter` and `omit` write their frozen result directly instead of through `fromEntries` (6 to 11 times faster), and record and JSON-copy validation read one property descriptor at a time instead of building them all at once (about twice as fast for JSON copies in V8). Behavior and error messages are unchanged.
- Updated dependencies: @okikio/activity (npm)@0.1.0, @okikio/authz (npm)@0.1.0, @okikio/capability (npm)@0.1.0, @okikio/collection (npm)@0.1.0, @okikio/context (npm)@0.1.0, @okikio/dispose (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/result (npm)@0.1.0, @okikio/scheduler (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/task (npm)@0.1.0, @okikio/telemetry (npm)@0.1.0
- Updated dependencies: @okikio/activity (npm)@0.0.1-beta.2, @okikio/authz (npm)@0.0.1-beta.2, @okikio/capability (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/scheduler (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/task (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2

## 0.1.0-beta.1 — 2026-12-16

### Minor changes

- [fcc5618](https://github.com/okikio/utils/commit/fcc561871925310714d90223de04f488c5b15eae) PostgreSQL workers now leave work queued for a worker that accepts its original policy. Drain workers and migrate
  to schema revision 7 before restarting them. Keep the original policy available until its runs and cleanup finish.

  Workers also avoid exceeding the JavaScript argument limit when one scope contains many sibling queues.

### Patch changes

- Updated dependencies: @okikio/activity (npm)@0.0.1-beta.2, @okikio/authz (npm)@0.0.1-beta.2, @okikio/capability (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/scheduler (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/task (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2

## 0.1.0-beta — 2026-12-16

### Minor changes

- [041ee9ea](https://github.com/okikio/utils/commit/041ee9eaf3d5d530ebe99e05711c9d3f8b7d781f) Add typed durable actors with a PostgreSQL store. Submit ordered commands by actor address, run short synchronous
  turns, and recover committed replies by ticket after a worker is replaced. The store commits each reply with the new
  state and rejects expired or replaced claims.

  Actor turns can also arm, replace or cancel a one-shot alarm. PostgreSQL gives due alarms durable mailbox positions
  ahead of new commands and preserves those positions across worker replacement.

  Actor turns can stage typed effects in the transactional outbox. PostgreSQL operators can compact finished receipts
  without re-admitting old commands, and retry or skip an exact blocked head with a durable audit record.

### Patch changes

- Updated dependencies: @okikio/activity (npm)@0.0.1-beta.1, @okikio/authz (npm)@0.0.1-beta.1, @okikio/capability (npm)@0.0.1-beta.1, @okikio/collection (npm)@0.0.1-beta.1, @okikio/context (npm)@0.0.1-beta.1, @okikio/result (npm)@0.0.1-beta.1, @okikio/scheduler (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/task (npm)@0.0.1-beta.1, @okikio/telemetry (npm)@0.0.1-beta.1

## 0.0.1-beta — 2026-12-13

### Patch changes

- [659e8f4](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [e017c91](https://github.com/okikio/utils/commit/e017c91aac1075d706ddbefb2e74356bca059765) Stored contracts now read tolerantly, so a newer writer that adds a field does not break an older reader during a
  rolling deploy. Meter readings and the new `EffectEncodedSchema` keep unknown fields. `placement.StoredSelectionSchema`
  reads saved placement with every rule of `SelectionSchema` but ignores unknown fields, and storage and the executor use
  it. Workflow inspection results drop unknown fields instead of rejecting them. Caller input stays strict.
- [4d23adc](https://github.com/okikio/utils/commit/4d23adcc40fb0013973e563c3506e7ce76ee23ec) A submitted run's `scope` is now a partition path, such as `acme/sales/emea`. The client and the PostgreSQL store
  check it with the same parser and throw `ScopeError` for a value that breaks the path rules. Submissions accept a
  `priority` band from 1 to 5, and a submitted activity accepts `demand` and `constraints`. Activity options in a
  workflow accept a `scope` below the run's scope, a `demand` and `constraints`. None of these options is part of the
  dedupe key or of an instruction digest.

  The PostgreSQL store saves each new job in the fairness tree: its leaf is the run's scope under the requested band,
  lowered to the scope's `top_band` (3 when none is set), and the store saves every tree node from the root to the leaf.
  The new `partition` namespace of `@okikio/workflow` exports the checks. Claims do not use the tree yet.
- [c65f735](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- [521335a](https://github.com/okikio/utils/commit/521335ac64d372cc375876de4b2c12bee72dac04) Use `controls: 'verify'` in `replay.check()` to check saved steps inside successful parallel and mapped branches.
  The check rejects an opaque race, retry or unsuccessful control. The default still returns saved control results.
  Local branches now finish their deferred work before returning or starting the next retry attempt.
- [0d264cd](https://github.com/okikio/utils/commit/0d264cd419c7b3bd48978d04049d8bf4c2a01904) Workers claim up to 16 jobs per transaction through the new optional `ExecutionStore.takeBatch()`, which the
  PostgreSQL store implements. It never takes more than the free slots of the host and its compute ancestors. Host
  renewal and recovery now run on their own timers, so they no longer delay claims. A notification wakes the worker after
  a further 5 ms, so a burst of inserts causes one scan. A PostgreSQL store opened without notifications reports a
  `workflow.notifications` warning notice.
- Publish the first test release on npm and JSR.
- [cf17e2d](https://github.com/okikio/utils/commit/cf17e2dad7a18825705e38afb6a46483733381fe) Install the runtime dependencies of Server and Workflow directly. Query uses the SQL dialect for quoted identifiers and numbered parameters. PostgreSQL names over 63 bytes and malformed Unicode now fail before execution.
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
- [38370a3](https://github.com/okikio/utils/commit/38370a350b311eff41e808cdd000174d6a6464a0) A durable worker now sends activity progress through `@okikio/telemetry/progress`. Each report goes to the trace, and
  only the newest value of each progress effect is saved, before the attempt's result. A rejected progress write is
  counted and no longer fails the activity.
- [8a17d97](https://github.com/okikio/utils/commit/8a17d97722cd342e0b7e2edc82e30c9ab7c950f9) A full remote engine no longer prevents another engine or local activity from claiming jobs. Reservations cover preflight through cleanup.
- [438cddd](https://github.com/okikio/utils/commit/438cdddc555251fd44f1e03e2bdc5016bb92dac3) Keep the minimum delay between recovery scans, including after a failed scan or an immediate request for more work.
- [f3cff20](https://github.com/okikio/utils/commit/f3cff209d212e332a2de4709af4a81676f28474f) `placement.session()` accepts `borrows`, the session policy's `maximumBorrows`, with the reference's `id`. The
  saved placement then carries `session: { id, borrows }`, and the PostgreSQL workflow store treats the session's
  borrows as capacity: it claims at most `borrows` jobs of one session at one time and passes over the rest until one
  settles, instead of letting the owner refuse them as `busy`. The borrows are `borrow` unit rows of the owner
  `session:<id>` in the `capacity` table, made when a job is saved, so no new migration is needed. A claim never waits
  for a borrow, and the candidate scan leaves out the jobs of a session whose borrows are all held. A placement with a
  `session` requires an exact executor (`on`), and nested placements with different sessions are rejected.
  `@okikio/sql/postgres` adds `fn.concat()`.
- Updated dependencies: @okikio/activity (npm)@0.0.1-beta, @okikio/authz (npm)@0.0.1-beta, @okikio/capability (npm)@0.0.1-beta, @okikio/collection (npm)@0.0.1-beta, @okikio/context (npm)@0.0.1-beta, @okikio/dispose (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/result (npm)@0.0.1-beta, @okikio/scheduler (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/task (npm)@0.0.1-beta, @okikio/telemetry (npm)@0.0.1-beta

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
- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Request activities and child workflows through context triggers, including background acceptance through effects. Add
  standard latest-value progress reports, direct typed resource definitions, and durable cleanup registrations. Reuse
  process and thread providers for saved activity execution. Cover service integration, worker crashes, cleanup,
  cancellation, and operator repair with PostgreSQL container scenarios.

### Patch changes

- Updated dependencies: @okikio/authz@0.1.0, @okikio/capability@1.0.0, @okikio/collection@1.0.0, @okikio/context@1.0.0, @okikio/dispose@0.1.0, @okikio/duration@0.1.0, @okikio/result@1.0.0, @okikio/scheduler@1.0.0, @okikio/schema@1.0.0, @okikio/task@0.1.0, @okikio/telemetry@0.1.0
