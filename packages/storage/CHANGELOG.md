# @okikio/storage

## 0.3.0 — 2026-12-27

### Minor changes

- [d5b13df1](https://github.com/okikio/utils/commit/d5b13df1bc07b5403f3deea1f854ccf6a821cde2) Keep a work queue in SQLite with `@okikio/storage/queue/sqlite`. It takes any connection with `prepare()`, such as `node:sqlite`, `bun:sqlite`, Cloudflare D1 or a connection made for `@okikio/opfs`. Each change is one statement, so the host needs no transactions.

### Patch changes

- [19c611f5](https://github.com/okikio/utils/commit/19c611f5f79e78226304b42e891df37f6d620fef) Stop a claim from reading every run of a namespace for each job. When a namespace was newer than PostgreSQL's last `ANALYZE`, a tenant with many ready jobs could reach the statement timeout.
- [57b5d7cc](https://github.com/okikio/utils/commit/57b5d7cca52f40b5c4a873caf764a59128fbf9a9) Count delayed work as queued in the PostgreSQL queue's `stats()`. Before, an item that was not due yet appeared in no count, although it held capacity.
- Updated dependencies: @okikio/capability (npm)@0.2.1, @okikio/collection (npm)@0.1.5, @okikio/context (npm)@0.1.5, @okikio/http (npm)@0.1.5, @okikio/result (npm)@0.1.5, @okikio/scheduler (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/server (npm)@0.1.5, @okikio/telemetry (npm)@0.1.5, @okikio/workflow (npm)@0.1.5

## 0.2.0 — 2026-12-22

### Minor changes

- [49070efb](https://github.com/okikio/utils/commit/49070efba17fcb182f2b3e15eee2488a1c7e8c57) Expose typed workflow operator contracts for pause, resume, and cancel, including OpenAPI request and success bodies.

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.2.0, @okikio/collection (npm)@0.1.4, @okikio/context (npm)@0.1.4, @okikio/http (npm)@0.1.4, @okikio/result (npm)@0.1.4, @okikio/scheduler (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/server (npm)@0.1.4, @okikio/sql (npm)@0.1.3, @okikio/telemetry (npm)@0.1.4, @okikio/workflow (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- [1e3bdb9b](https://github.com/okikio/utils/commit/1e3bdb9b661a596c3b4e1c5a2e9c18ed78640ec0) Explain public utility calls with concrete inputs, outputs, and cleanup. Ship operation skills for Schema, Format, and Context.
- Updated dependencies: @okikio/capability (npm)@0.1.3, @okikio/collection (npm)@0.1.3, @okikio/context (npm)@0.1.3, @okikio/result (npm)@0.1.3, @okikio/scheduler (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/sql (npm)@0.1.2, @okikio/telemetry (npm)@0.1.3, @okikio/workflow (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.1.2, @okikio/collection (npm)@0.1.2, @okikio/context (npm)@0.1.2, @okikio/result (npm)@0.1.2, @okikio/scheduler (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/telemetry (npm)@0.1.2, @okikio/workflow (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/capability (npm)@0.1.1, @okikio/collection (npm)@0.1.1, @okikio/context (npm)@0.1.1, @okikio/dispose (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/result (npm)@0.1.1, @okikio/scheduler (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/sql (npm)@0.1.1, @okikio/telemetry (npm)@0.1.1, @okikio/workflow (npm)@0.1.1

## 0.1.0 — 2026-12-18

### Minor changes

- [fcc56187](https://github.com/okikio/utils/commit/fcc561871925310714d90223de04f488c5b15eae) PostgreSQL workers now leave work queued for a worker that accepts its original policy. Drain workers and migrate
  to schema revision 7 before restarting them. Keep the original policy available until its runs and cleanup finish.

  Workers also avoid exceeding the JavaScript argument limit when one scope contains many sibling queues.
- [c0a6a5bf](https://github.com/okikio/utils/commit/c0a6a5bf7c3ecf76061a8c49f8e2cd6d38e4c2bf) Keep PostgreSQL compute slots reserved when an external process outlives its worker. Drain workers and migrate
  to schema revision 8. Call `store.allocate` before launch and `store.confirmStopped` only after the provider
  has permanently stopped that launch. Inspect unresolved launches with `store.allocations`.
- [041ee9ea](https://github.com/okikio/utils/commit/041ee9eaf3d5d530ebe99e05711c9d3f8b7d781f) Add typed durable actors with a PostgreSQL store. Submit ordered commands by actor address, run short synchronous
  turns, and recover committed replies by ticket after a worker is replaced. The store commits each reply with the new
  state and rejects expired or replaced claims.

  Actor turns can also arm, replace or cancel a one-shot alarm. PostgreSQL gives due alarms durable mailbox positions
  ahead of new commands and preserves those positions across worker replacement.

  Actor turns can stage typed effects in the transactional outbox. PostgreSQL operators can compact finished receipts
  without re-admitting old commands, and retry or skip an exact blocked head with a durable audit record.
- Publish the first post-beta version of the Utils workspace. Use `0.1.0` for this package and its Utils dependencies. When upgrading from a beta, review the entries below for API and database migration instructions.

### Patch changes

- [fba909bc](https://github.com/okikio/utils/commit/fba909bc56571cfaf0bd9e2bc50f0bcd67eedd49) The PostgreSQL workflow store also runs on any `@okikio/sql` database, such as a node-postgres pool bound with `@okikio/sql/postgres/pg`. `open`, `begin`, `inspector`, `migrationStatus`, `planMigrations` and `migrate` accept it alongside a Postgres.js pool. Domain SQL then receives an `Executor`, and workers poll, since the port has no `LISTEN`; `notifications: true` throws for such a database. A Postgres.js pool behaves as before.
- [fe84e6f8](https://github.com/okikio/utils/commit/fe84e6f8479de7775e5bf8d0c6a87976f79a8c35) The Postgres outbox gains `completed()` and `remove()` for retiring completed messages after the application's own checks. `completed()` lists completed messages before a cutoff, oldest first, with an optional SQL condition applied before the limit, and takes no locks. `remove()` deletes one completed message inside the caller's transaction, under the namespace lock, and returns `false` when the message is missing, failed, pending or too recent. Failed messages are never touched, so they stay for operator recovery. `prune()` is unchanged. `resize()` raises a namespace's stored `maximum` from an expected policy to a new one inside the caller's transaction, and returns `'replayed'` when that change already committed.
- [59bae4f6](https://github.com/okikio/utils/commit/59bae4f64a7f50bc7d1112338aadc1d3ca11d9b6) The Postgres workflow store and its inspector send no SQL strings. Every statement is a named, typed function in `workflow/postgres/statements/`, and `statements.sql` holds the compiled SQL that the statement tests compare and ask PostgreSQL to describe. The public API, the saved schema and the behavior stay the same; inspection times keep their published millisecond form and queue cursors keep microseconds.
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
- [8a78e553](https://github.com/okikio/utils/commit/8a78e553a5a8c0748842440711bef092532a4f9d) `@okikio/sql` splits into a dialect-neutral core and one entry point per SQL dialect. `@okikio/sql` keeps expressions, conditions, tables, scope checks and the executor port; `@okikio/sql/postgres` adds PostgreSQL statements, types, the `fn` catalog, `json`, DDL and triggers; and the Postgres.js binding moves to `@okikio/sql/postgres/postgresjs`. Every type, table and expression knows its dialect, and mixing two dialects throws. Statements now enforce tabular scope: an expression's type names the tables, aliases and named rows it reads, and a statement that reads a source it does not define fails to type-check and throws when built. Correlated subqueries pass their outer columns up; named subqueries, unions, constraints and triggers must stay within their own sources. `collate` and `later` are functions of the PostgreSQL entry point, and a NULL value is written `cast(null as type)`.
- [b1cbac06](https://github.com/okikio/utils/commit/b1cbac06856acada13cbae025a97914f185f87a8) `@okikio/sql` now reads the same values through PgBouncer, Supavisor, Neon, Supabase, TimescaleDB, Citus, ParadeDB, AlloyDB Omni, CockroachDB and YugabyteDB as through PostgreSQL. Floats are read as their exact bytes, timestamps, times and intervals as whole numbers of days and microseconds, so `extra_float_digits`, `DateStyle`, `IntervalStyle` and `TimeZone` no longer change a value; Supabase's `extra_float_digits = 0` used to round floats to 15 digits. A value that a read uses more than once is computed once. `integer` and `smallint` cast to `int4` and `int2`, `count` returns `int4`, and arithmetic keeps its left operand's type, so CockroachDB's 64-bit `int` cannot widen a result. The `pg` binding cancels with the protocol's cancel request, which poolers route to the right server, and falls back to `pg_cancel_backend`. The new `@okikio/sql/postgres/cockroach` entry point holds the types for CockroachDB, which lacks `float8send`. A row function names its columns, `sum` accepts nullable inputs, and decimals in scientific notation are read.
- [429baa77](https://github.com/okikio/utils/commit/429baa77a60f5509c3eb4f98fbe92fad77b8a531) The PostgreSQL workflow store now claims jobs in fair order. Jobs wait in leaves of a scope tree, and each claim walks
  that tree by stride passes, so one tenant that queued 10,000 jobs does not make another tenant's one job wait behind
  them. Jobs of a scope that also has child scopes run as one more child of that scope. A leaf whose jobs a host cannot
  take now is passed over for the rest of the batch. Every 16th pick takes the oldest job that waited longer than 60 s,
  whatever its scope; set `open({ fairness: { every, ageLimitMs } })` to change this. A settled job's charge moves toward
  the time it really ran, and a lost claim whose job is ready again returns its charge.

  `@okikio/scheduler/fair` keeps its passes as whole numbers and exports `step()`, `hash()`, `Stride`, `Weight`, `Self`,
  `cost()`, `correct()`, `average()`, `Scale` and `DefaultDemand`, so a store can compute the same order.
- [811adc78](https://github.com/okikio/utils/commit/811adc788476e63001e234a33b58d903c46fa461) The outbox's public `messages` table has an explicit type, so `@okikio/storage` passes JSR's slow-type check again.
- [c65f735e](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- [fe12e211](https://github.com/okikio/utils/commit/fe12e2119ba861d6b7d23793394a4e36c6f15f3a) The Postgres session and state adapters are built on `@okikio/sql`, with no SQL strings. Their tables are typed in `schema.ts`, their statements in `statements.ts`, and `statements.sql` holds the compiled SQL that the statement tests compare and ask PostgreSQL to describe. Both accept a Postgres.js pool or any `@okikio/sql` database, so another client or ORM can back them. The state adapter keeps its reserved-connection transaction for a Postgres.js pool and uses the database's own transactions otherwise.
- [8b5c749f](https://github.com/okikio/utils/commit/8b5c749f2ae8b3b42d3e686417a8a922a47aecf2) The Postgres workflow schema is defined with `@okikio/sql` instead of one SQL script. Its tables, trigger functions and triggers live in `workflow/postgres/schema/`, and `migrate()` runs the same idempotent steps in the same order, so revision 1 and 2 databases still reach revision 3. `check()` now compares every column the revision defines, with its type, with the installed schema.
- [9b10fdbc](https://github.com/okikio/utils/commit/9b10fdbcb8bdf05ac1ceeb4b349d68cdef6bbbab) The PostgreSQL workflow store checks scope and constraint limits in its fair claim. `configureScope(scope, policy)`
  sets a scope's `weight`, `maxActive`, start `rate`, `topBand` and `paused`; a limit applies to the scope's whole subtree
  in every band. `configureConstraint(key, policy)` sets `maxActive`, `rate` and `paused` for a shared key such as
  `host:example.com`, which a job names in `constraints`. Active counts are read from the jobs table, so a settled or
  recovered job frees its place at once.
- Publish the first test release on npm and JSR.
- [9ac02d6f](https://github.com/okikio/utils/commit/9ac02d6f83be40e40d7d58eedf4e77106d57af30) PostgreSQL workflow claims and submissions no longer hold a lock for the whole namespace. A claim now waits only for
  claims by hosts that share a compute node with a declared capacity. The unique dedupe index decides duplicate
  submissions, and a root run waits only for other roots of the same policy while it checks pending-root limits.
  Registration locks each compute node it saves instead of the namespace.
- [f2f5e622](https://github.com/okikio/utils/commit/f2f5e622a31f6b0d65529c7631c504a0a85b9750) Move dependencies to their latest releases. Telemetry's optional OpenTelemetry packages move to the 3.1.1 stable line, the 0.301.2 exporters and API 1.10.0; callers that pass their own OpenTelemetry 2.x providers or exporters should upgrade them too. Duration uses `temporal-polyfill` 1.0.8, storage uses `postgres` 4.1.1, and the `@std/async` and `@std/http` floors move to 1.5.1 and 1.1.4.
- [659e8f43](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [622ce326](https://github.com/okikio/utils/commit/622ce326c55ed07d74fba5a236f97c6a1e03aa01) Preserve every row in inserts that use only database defaults, including identity, generated and zero-column tables.
  Generate valid table definitions for reserved or colliding binding names and catalog text containing comment terminators
  or line breaks, while preserving the database identifiers and columns named `__proto__`. Custom types named
  `constructor`, `__proto__` or `toString` keep their schema-qualified codecs instead of selecting inherited object
  properties. Accept both supported Temporal constructor families.
  The Drizzle adapter now uses update factories for inserts only when no database or application default exists.

  PostgreSQL state saves explicitly select READ COMMITTED isolation through the generic database adapter. Competing
  versioned saves return one successful replacement and one conflict even when the pool defaults to stronger isolation.
- [f3cff209](https://github.com/okikio/utils/commit/f3cff209d212e332a2de4709af4a81676f28474f) `placement.session()` accepts `borrows`, the session policy's `maximumBorrows`, with the reference's `id`. The
  saved placement then carries `session: { id, borrows }`, and the PostgreSQL workflow store treats the session's
  borrows as capacity: it claims at most `borrows` jobs of one session at one time and passes over the rest until one
  settles, instead of letting the owner refuse them as `busy`. The borrows are `borrow` unit rows of the owner
  `session:<id>` in the `capacity` table, made when a job is saved, so no new migration is needed. A claim never waits
  for a borrow, and the candidate scan leaves out the jobs of a session whose borrows are all held. A placement with a
  `session` requires an exact executor (`on`), and nested placements with different sessions are rejected.
  `@okikio/sql/postgres` adds `fn.concat()`.
- [c8c270e0](https://github.com/okikio/utils/commit/c8c270e07fe6f1482b335a527291e55a93df3985) The PostgreSQL workflow store has audited operator controls. `drainHost(id, audit)` stops new claims on a host.
  `rerun(ref, audit)` accepts a new run like a root run that ended. `promote(ref, job, band, audit)` moves a ready job to
  another band. `cancelWhere(filter, options)` cancels up to 1000 unfinished runs under a scope prefix, and only counts
  them with `dryRun`. `configureScope` and `configureConstraint` take an optional `audit` and now return the new
  `revision`. Each control writes its audit row in the same transaction as the change. When the caller passes the revision
  it last read, the control fails with `control_conflict` if it changed since.
- [5ba5cb2a](https://github.com/okikio/utils/commit/5ba5cb2aa5f80950690f52baa266871fd4772b94) The Postgres outbox is built on `@okikio/sql`, with no SQL strings. Its tables and statements are typed, and its tests compare every statement with committed SQL and ask PostgreSQL to describe it. Every call that joins the caller's transaction accepts a Postgres.js transaction or any `@okikio/sql` executor, and `open()` and `migrate()` accept a Postgres.js pool or an executor that can begin transactions, so an application using Drizzle, Kysely or another client joins its own transaction. `completed({ where })` takes a typed condition built from the exported `messages` table. Payloads travel as JSON text, so no client encodes a string twice.
- [e772d91c](https://github.com/okikio/utils/commit/e772d91c162a8823a51adec992aff7d0eaf6cfe5) The Postgres queue adapter is built on `@okikio/sql`, with no SQL strings. Its tables are typed in `queue/schema.ts`, its statements in `queue/statements.ts`, and `queue/statements.sql` holds the compiled SQL that the statement tests compare and ask PostgreSQL to describe. `open()` and `migrate()` accept a Postgres.js pool or any `@okikio/sql` database, so another client or ORM can back the queue. Aborting an operation still cancels its running query with the Postgres.js pool.
- [3f45ba08](https://github.com/okikio/utils/commit/3f45ba0863b93a07363cc0e0747b1371cd3de444) The PostgreSQL workflow store keeps a compute node's `capacity` as unit rows in a new `capacity` table (schema revision
  5). A claim locks free units with `FOR UPDATE SKIP LOCKED`, so hosts under one shared node claim at the same time
  instead of waiting for one capacity check, and the per-claim count of running jobs is gone. A unit is free again as soon
  as its job is no longer claimed, so no other operation writes to it. Registration refuses a compute capacity above
  65,536 units. Drain workers and call `migrate()` to upgrade; workers fill the units when they register again.
- [a742476e](https://github.com/okikio/utils/commit/a742476e1699ab0afc0af573285cb81a21d6d06a) Use `store.fanout` in a PostgreSQL activity to admit up to sixteen named successors together. Repeating the
  same event and routing plan on a replacement worker returns the original run references. Keep the routing
  version and inputs available for retries. A changed plan fails with `receipt_conflict`.
- [24cb5f19](https://github.com/okikio/utils/commit/24cb5f19cd6db05691e8715f132d523eaab4e16a) The PostgreSQL workflow store now activates workflow runs in fair order across scopes, as it claims jobs. Ready runs
  are grouped by scope and band, and each activation walks the same tree by the activation pass `apass`, with cost 1.
  Before, an activation took the oldest ready run of the namespace.
- [e017c91a](https://github.com/okikio/utils/commit/e017c91aac1075d706ddbefb2e74356bca059765) Stored contracts now read tolerantly, so a newer writer that adds a field does not break an older reader during a
  rolling deploy. Meter readings and the new `EffectEncodedSchema` keep unknown fields. `placement.StoredSelectionSchema`
  reads saved placement with every rule of `SelectionSchema` but ignores unknown fields, and storage and the executor use
  it. Workflow inspection results drop unknown fields instead of rejecting them. Caller input stays strict.
- [b02b6024](https://github.com/okikio/utils/commit/b02b60240edb12c50092c19899e67f523b5d98db) The PostgreSQL workflow schema moves to revision 4, which adds the tables of fair scheduling: `nodes` (one row per
  node of the scope tree, under each priority band), `scopes` (the policy of one scope path in every band),
  `constraints` (shared limits that are not tenants), `runs.priority`, and each job's leaf, lane, class, demand, cost
  and constraint keys. Drain workers and call `migrate()` to upgrade. The upgrade turns a stored
  scope that breaks the scope path rules, such as `a//b`, into one percent-encoded segment (`a%2F%2Fb`). It stops with
  `scope_invalid` or `scope_conflict`, and changes nothing, when a scope has no valid form or its escaped form is already
  in use by a run with the same key. Claims do not use the new tables yet.
- [93284bc3](https://github.com/okikio/utils/commit/93284bc35a61413164c2e62e139f9956f25b08ef) `@okikio/sql` statements now run unchanged through Postgres.js, pg, Drizzle, Kysely, Prisma 7, TypeORM, Sequelize, knex, MikroORM, Slonik, pg-promise, Bun's SQL, Deno's `@db/postgres` and PGlite, on PostgreSQL 14 to 19. Every number travels as text, so a client that writes values into the SQL cannot turn `-2147483648` into an out-of-range expression, and `double` keeps `NaN`, `±Infinity` and `-0`. Timestamps cover every year PostgreSQL holds and are read as exact epoch seconds. Text and JSON strings with NUL or a lone UTF-16 surrogate are refused instead of failing in the database or being changed silently, and a statement over 65,535 parameters fails with a clear error. The compiled template pieces are a real template object, which Bun's SQL and Slonik require, and a 5,000-row insert no longer overflows the stack.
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
- [9546c31b](https://github.com/okikio/utils/commit/9546c31b1f9b6d136d3aa242c65f917e76109ed4) The PostgreSQL workflow inspector can now show fair scheduling. `scopes()` lists scope policies with the ready and
  claimed jobs of each subtree. `constraints()` lists constraint keys with their live claims. `capacity()` lists the
  capacity units of each owner and how many are held. `dispatches()` reads per-minute claim totals of a scope prefix.
  `explain(ref, job)` reports each claim test for one job, in claim order, with a reason and the time it can pass next.

  Schema revision 6 adds the `dispatches` table, which each fair claim batch adds to, and the `changes` table for the
  audit of operator controls. `prune()` deletes claim totals older than 14 days. Upgrade with `migrate()` while hosts are
  drained, as for earlier revisions.
- [e0e16c4c](https://github.com/okikio/utils/commit/e0e16c4c0cb4d8220a9ef57de8092a7505dd4b1e) New `@okikio/storage/workflow/postgres/admin` entry for a workflow UI. `routes({ inspector, store })` returns the
  inspector views and the audited operator controls as a plain route list, each with a method, path, permission and input
  schema. `handler(list, { authorize, actor })` serves the list as a Web Fetch handler, which Hono can mount with
  `app.mount('/admin', handler)`. Read routes need `workflow.read` and control routes need `workflow.control`. The
  application names the actor of each control, so a request body cannot choose it. The store type now declares `pause`
  and `resume` as always present.
- Updated dependencies: @okikio/capability (npm)@0.1.0, @okikio/collection (npm)@0.1.0, @okikio/context (npm)@0.1.0, @okikio/dispose (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/result (npm)@0.1.0, @okikio/scheduler (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/sql (npm)@0.1.0, @okikio/telemetry (npm)@0.1.0, @okikio/workflow (npm)@0.1.0
- Updated dependencies: @okikio/capability (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/scheduler (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2, @okikio/workflow (npm)@0.1.0-beta.1

## 0.1.0-beta.1 — 2026-12-16

### Minor changes

- [fcc5618](https://github.com/okikio/utils/commit/fcc561871925310714d90223de04f488c5b15eae) PostgreSQL workers now leave work queued for a worker that accepts its original policy. Drain workers and migrate
  to schema revision 7 before restarting them. Keep the original policy available until its runs and cleanup finish.

  Workers also avoid exceeding the JavaScript argument limit when one scope contains many sibling queues.
- [c0a6a5b](https://github.com/okikio/utils/commit/c0a6a5bf7c3ecf76061a8c49f8e2cd6d38e4c2bf) Keep PostgreSQL compute slots reserved when an external process outlives its worker. Drain workers and migrate
  to schema revision 8. Call `store.allocate` before launch and `store.confirmStopped` only after the provider
  has permanently stopped that launch. Inspect unresolved launches with `store.allocations`.

### Patch changes

- Updated dependencies: @okikio/capability (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/scheduler (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2, @okikio/workflow (npm)@0.1.0-beta.1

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

- Updated dependencies: @okikio/capability (npm)@0.0.1-beta.1, @okikio/collection (npm)@0.0.1-beta.1, @okikio/context (npm)@0.0.1-beta.1, @okikio/result (npm)@0.0.1-beta.1, @okikio/scheduler (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/telemetry (npm)@0.0.1-beta.1, @okikio/workflow (npm)@0.1.0-beta

## 0.0.1-beta — 2026-12-13

### Patch changes

- Use `store.fanout` in a PostgreSQL activity to admit up to sixteen named successors together. Repeating the
  same event and routing plan on a replacement worker returns the original run references. Keep the routing
  version and inputs available for retries. A changed plan fails with `receipt_conflict`.
- [c8c270e](https://github.com/okikio/utils/commit/c8c270e07fe6f1482b335a527291e55a93df3985) The PostgreSQL workflow store has audited operator controls. `drainHost(id, audit)` stops new claims on a host.
  `rerun(ref, audit)` accepts a new run like a root run that ended. `promote(ref, job, band, audit)` moves a ready job to
  another band. `cancelWhere(filter, options)` cancels up to 1000 unfinished runs under a scope prefix, and only counts
  them with `dryRun`. `configureScope` and `configureConstraint` take an optional `audit` and now return the new
  `revision`. Each control writes its audit row in the same transaction as the change. When the caller passes the revision
  it last read, the control fails with `control_conflict` if it changed since.
- [5ba5cb2](https://github.com/okikio/utils/commit/5ba5cb2aa5f80950690f52baa266871fd4772b94) The Postgres outbox is built on `@okikio/sql`, with no SQL strings. Its tables and statements are typed, and its tests compare every statement with committed SQL and ask PostgreSQL to describe it. Every call that joins the caller's transaction accepts a Postgres.js transaction or any `@okikio/sql` executor, and `open()` and `migrate()` accept a Postgres.js pool or an executor that can begin transactions, so an application using Drizzle, Kysely or another client joins its own transaction. `completed({ where })` takes a typed condition built from the exported `messages` table. Payloads travel as JSON text, so no client encodes a string twice.
- [59bae4f](https://github.com/okikio/utils/commit/59bae4f64a7f50bc7d1112338aadc1d3ca11d9b6) The Postgres workflow store and its inspector send no SQL strings. Every statement is a named, typed function in `workflow/postgres/statements/`, and `statements.sql` holds the compiled SQL that the statement tests compare and ask PostgreSQL to describe. The public API, the saved schema and the behavior stay the same; inspection times keep their published millisecond form and queue cursors keep microseconds.
- [e0e16c4](https://github.com/okikio/utils/commit/e0e16c4c0cb4d8220a9ef57de8092a7505dd4b1e) New `@okikio/storage/workflow/postgres/admin` entry for a workflow UI. `routes({ inspector, store })` returns the
  inspector views and the audited operator controls as a plain route list, each with a method, path, permission and input
  schema. `handler(list, { authorize, actor })` serves the list as a Web Fetch handler, which Hono can mount with
  `app.mount('/admin', handler)`. Read routes need `workflow.read` and control routes need `workflow.control`. The
  application names the actor of each control, so a request body cannot choose it. The store type now declares `pause`
  and `resume` as always present.
- [659e8f4](https://github.com/okikio/utils/commit/659e8f4311188b0ee28c1972b71b5239a6bc717d) Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
  names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
  clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
  schemas in `@okikio/storage/types`.

  `@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
  The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
  The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
- [9b10fdb](https://github.com/okikio/utils/commit/9b10fdbcb8bdf05ac1ceeb4b349d68cdef6bbbab) The PostgreSQL workflow store checks scope and constraint limits in its fair claim. `configureScope(scope, policy)`
  sets a scope's `weight`, `maxActive`, start `rate`, `topBand` and `paused`; a limit applies to the scope's whole subtree
  in every band. `configureConstraint(key, policy)` sets `maxActive`, `rate` and `paused` for a shared key such as
  `host:example.com`, which a job names in `constraints`. Active counts are read from the jobs table, so a settled or
  recovered job frees its place at once.
- [e017c91](https://github.com/okikio/utils/commit/e017c91aac1075d706ddbefb2e74356bca059765) Stored contracts now read tolerantly, so a newer writer that adds a field does not break an older reader during a
  rolling deploy. Meter readings and the new `EffectEncodedSchema` keep unknown fields. `placement.StoredSelectionSchema`
  reads saved placement with every rule of `SelectionSchema` but ignores unknown fields, and storage and the executor use
  it. Workflow inspection results drop unknown fields instead of rejecting them. Caller input stays strict.
- [8b5c749](https://github.com/okikio/utils/commit/8b5c749f2ae8b3b42d3e686417a8a922a47aecf2) The Postgres workflow schema is defined with `@okikio/sql` instead of one SQL script. Its tables, trigger functions and triggers live in `workflow/postgres/schema/`, and `migrate()` runs the same idempotent steps in the same order, so revision 1 and 2 databases still reach revision 3. `check()` now compares every column the revision defines, with its type, with the installed schema.
- [9546c31](https://github.com/okikio/utils/commit/9546c31b1f9b6d136d3aa242c65f917e76109ed4) The PostgreSQL workflow inspector can now show fair scheduling. `scopes()` lists scope policies with the ready and
  claimed jobs of each subtree. `constraints()` lists constraint keys with their live claims. `capacity()` lists the
  capacity units of each owner and how many are held. `dispatches()` reads per-minute claim totals of a scope prefix.
  `explain(ref, job)` reports each claim test for one job, in claim order, with a reason and the time it can pass next.

  Schema revision 6 adds the `dispatches` table, which each fair claim batch adds to, and the `changes` table for the
  audit of operator controls. `prune()` deletes claim totals older than 14 days. Upgrade with `migrate()` while hosts are
  drained, as for earlier revisions.
- [4d23adc](https://github.com/okikio/utils/commit/4d23adcc40fb0013973e563c3506e7ce76ee23ec) A submitted run's `scope` is now a partition path, such as `acme/sales/emea`. The client and the PostgreSQL store
  check it with the same parser and throw `ScopeError` for a value that breaks the path rules. Submissions accept a
  `priority` band from 1 to 5, and a submitted activity accepts `demand` and `constraints`. Activity options in a
  workflow accept a `scope` below the run's scope, a `demand` and `constraints`. None of these options is part of the
  dedupe key or of an instruction digest.

  The PostgreSQL store saves each new job in the fairness tree: its leaf is the run's scope under the requested band,
  lowered to the scope's `top_band` (3 when none is set), and the store saves every tree node from the root to the leaf.
  The new `partition` namespace of `@okikio/workflow` exports the checks. Claims do not use the tree yet.
- [9ac02d6](https://github.com/okikio/utils/commit/9ac02d6f83be40e40d7d58eedf4e77106d57af30) PostgreSQL workflow claims and submissions no longer hold a lock for the whole namespace. A claim now waits only for
  claims by hosts that share a compute node with a declared capacity. The unique dedupe index decides duplicate
  submissions, and a root run waits only for other roots of the same policy while it checks pending-root limits.
  Registration locks each compute node it saves instead of the namespace.
- [93284bc](https://github.com/okikio/utils/commit/93284bc35a61413164c2e62e139f9956f25b08ef) `@okikio/sql` statements now run unchanged through Postgres.js, pg, Drizzle, Kysely, Prisma 7, TypeORM, Sequelize, knex, MikroORM, Slonik, pg-promise, Bun's SQL, Deno's `@db/postgres` and PGlite, on PostgreSQL 14 to 19. Every number travels as text, so a client that writes values into the SQL cannot turn `-2147483648` into an out-of-range expression, and `double` keeps `NaN`, `±Infinity` and `-0`. Timestamps cover every year PostgreSQL holds and are read as exact epoch seconds. Text and JSON strings with NUL or a lone UTF-16 surrogate are refused instead of failing in the database or being changed silently, and a statement over 65,535 parameters fails with a clear error. The compiled template pieces are a real template object, which Bun's SQL and Slonik require, and a 5,000-row insert no longer overflows the stack.
- [f2f5e62](https://github.com/okikio/utils/commit/f2f5e622a31f6b0d65529c7631c504a0a85b9750) Move dependencies to their latest releases. Telemetry's optional OpenTelemetry packages move to the 3.1.1 stable line, the 0.301.2 exporters and API 1.10.0; callers that pass their own OpenTelemetry 2.x providers or exporters should upgrade them too. Duration uses `temporal-polyfill` 1.0.8, storage uses `postgres` 4.1.1, and the `@std/async` and `@std/http` floors move to 1.5.1 and 1.1.4.
- [811adc7](https://github.com/okikio/utils/commit/811adc788476e63001e234a33b58d903c46fa461) The outbox's public `messages` table has an explicit type, so `@okikio/storage` passes JSR's slow-type check again.
- [c65f735](https://github.com/okikio/utils/commit/c65f735ed677c2deda88d5066b98860cff867e4f) Raise dependency floors past published advisories. Telemetry moves to OpenTelemetry 2.12.1 (the 0.223.2 experimental packages), which fixes unbounded W3C Baggage parsing in `@opentelemetry/core` (GHSA-8988-4f7v-96qf), and replaces the deprecated `@opentelemetry/sdk-trace-node` and `@opentelemetry/sdk-trace-base` with `@opentelemetry/sdk-trace`. Hono requires 4.13.19, past the `serveStatic`, `hono/jsx`, `csrf()`, `validator('form')`, RegExpRouter, `mount()` and `css` advisories. Zod requires 4.6.6 or later, past the unbounded array-issue allocation (GHSA-mrhx-c7xc-m3w5).
- [24cb5f1](https://github.com/okikio/utils/commit/24cb5f19cd6db05691e8715f132d523eaab4e16a) The PostgreSQL workflow store now activates workflow runs in fair order across scopes, as it claims jobs. Ready runs
  are grouped by scope and band, and each activation walks the same tree by the activation pass `apass`, with cost 1.
  Before, an activation took the oldest ready run of the namespace.
- [fe12e21](https://github.com/okikio/utils/commit/fe12e2119ba861d6b7d23793394a4e36c6f15f3a) The Postgres session and state adapters are built on `@okikio/sql`, with no SQL strings. Their tables are typed in `schema.ts`, their statements in `statements.ts`, and `statements.sql` holds the compiled SQL that the statement tests compare and ask PostgreSQL to describe. Both accept a Postgres.js pool or any `@okikio/sql` database, so another client or ORM can back them. The state adapter keeps its reserved-connection transaction for a Postgres.js pool and uses the database's own transactions otherwise.
- [fe84e6f](https://github.com/okikio/utils/commit/fe84e6f8479de7775e5bf8d0c6a87976f79a8c35) The Postgres outbox gains `completed()` and `remove()` for retiring completed messages after the application's own checks. `completed()` lists completed messages before a cutoff, oldest first, with an optional SQL condition applied before the limit, and takes no locks. `remove()` deletes one completed message inside the caller's transaction, under the namespace lock, and returns `false` when the message is missing, failed, pending or too recent. Failed messages are never touched, so they stay for operator recovery. `prune()` is unchanged. `resize()` raises a namespace's stored `maximum` from an expected policy to a new one inside the caller's transaction, and returns `'replayed'` when that change already committed.
- [0d264cd](https://github.com/okikio/utils/commit/0d264cd419c7b3bd48978d04049d8bf4c2a01904) Workers claim up to 16 jobs per transaction through the new optional `ExecutionStore.takeBatch()`, which the
  PostgreSQL store implements. It never takes more than the free slots of the host and its compute ancestors. Host
  renewal and recovery now run on their own timers, so they no longer delay claims. A notification wakes the worker after
  a further 5 ms, so a burst of inserts causes one scan. A PostgreSQL store opened without notifications reports a
  `workflow.notifications` warning notice.
- [429baa7](https://github.com/okikio/utils/commit/429baa77a60f5509c3eb4f98fbe92fad77b8a531) The PostgreSQL workflow store now claims jobs in fair order. Jobs wait in leaves of a scope tree, and each claim walks
  that tree by stride passes, so one tenant that queued 10,000 jobs does not make another tenant's one job wait behind
  them. Jobs of a scope that also has child scopes run as one more child of that scope. A leaf whose jobs a host cannot
  take now is passed over for the rest of the batch. Every 16th pick takes the oldest job that waited longer than 60 s,
  whatever its scope; set `open({ fairness: { every, ageLimitMs } })` to change this. A settled job's charge moves toward
  the time it really ran, and a lost claim whose job is ready again returns its charge.

  `@okikio/scheduler/fair` keeps its passes as whole numbers and exports `step()`, `hash()`, `Stride`, `Weight`, `Self`,
  `cost()`, `correct()`, `average()`, `Scale` and `DefaultDemand`, so a store can compute the same order.
- [fba909b](https://github.com/okikio/utils/commit/fba909bc56571cfaf0bd9e2bc50f0bcd67eedd49) The PostgreSQL workflow store also runs on any `@okikio/sql` database, such as a node-postgres pool bound with `@okikio/sql/postgres/pg`. `open`, `begin`, `inspector`, `migrationStatus`, `planMigrations` and `migrate` accept it alongside a Postgres.js pool. Domain SQL then receives an `Executor`, and workers poll, since the port has no `LISTEN`; `notifications: true` throws for such a database. A Postgres.js pool behaves as before.
- [b1cbac0](https://github.com/okikio/utils/commit/b1cbac06856acada13cbae025a97914f185f87a8) `@okikio/sql` now reads the same values through PgBouncer, Supavisor, Neon, Supabase, TimescaleDB, Citus, ParadeDB, AlloyDB Omni, CockroachDB and YugabyteDB as through PostgreSQL. Floats are read as their exact bytes, timestamps, times and intervals as whole numbers of days and microseconds, so `extra_float_digits`, `DateStyle`, `IntervalStyle` and `TimeZone` no longer change a value; Supabase's `extra_float_digits = 0` used to round floats to 15 digits. A value that a read uses more than once is computed once. `integer` and `smallint` cast to `int4` and `int2`, `count` returns `int4`, and arithmetic keeps its left operand's type, so CockroachDB's 64-bit `int` cannot widen a result. The `pg` binding cancels with the protocol's cancel request, which poolers route to the right server, and falls back to `pg_cancel_backend`. The new `@okikio/sql/postgres/cockroach` entry point holds the types for CockroachDB, which lacks `float8send`. A row function names its columns, `sum` accepts nullable inputs, and decimals in scientific notation are read.
- [e772d91](https://github.com/okikio/utils/commit/e772d91c162a8823a51adec992aff7d0eaf6cfe5) The Postgres queue adapter is built on `@okikio/sql`, with no SQL strings. Its tables are typed in `queue/schema.ts`, its statements in `queue/statements.ts`, and `queue/statements.sql` holds the compiled SQL that the statement tests compare and ask PostgreSQL to describe. `open()` and `migrate()` accept a Postgres.js pool or any `@okikio/sql` database, so another client or ORM can back the queue. Aborting an operation still cancels its running query with the Postgres.js pool.
- Publish the first test release on npm and JSR.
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
- [622ce32](https://github.com/okikio/utils/commit/622ce326c55ed07d74fba5a236f97c6a1e03aa01) Preserve every row in inserts that use only database defaults, including identity, generated and zero-column tables.
  Generate valid table definitions for reserved or colliding binding names and catalog text containing comment terminators
  or line breaks, while preserving the database identifiers and columns named `__proto__`. Custom types named
  `constructor`, `__proto__` or `toString` keep their schema-qualified codecs instead of selecting inherited object
  properties. Accept both supported Temporal constructor families.
  The Drizzle adapter now uses update factories for inserts only when no database or application default exists.

  PostgreSQL state saves explicitly select READ COMMITTED isolation through the generic database adapter. Competing
  versioned saves return one successful replacement and one conflict even when the pool defaults to stronger isolation.
- [f3cff20](https://github.com/okikio/utils/commit/f3cff209d212e332a2de4709af4a81676f28474f) `placement.session()` accepts `borrows`, the session policy's `maximumBorrows`, with the reference's `id`. The
  saved placement then carries `session: { id, borrows }`, and the PostgreSQL workflow store treats the session's
  borrows as capacity: it claims at most `borrows` jobs of one session at one time and passes over the rest until one
  settles, instead of letting the owner refuse them as `busy`. The borrows are `borrow` unit rows of the owner
  `session:<id>` in the `capacity` table, made when a job is saved, so no new migration is needed. A claim never waits
  for a borrow, and the candidate scan leaves out the jobs of a session whose borrows are all held. A placement with a
  `session` requires an exact executor (`on`), and nested placements with different sessions are rejected.
  `@okikio/sql/postgres` adds `fn.concat()`.
- [b02b602](https://github.com/okikio/utils/commit/b02b60240edb12c50092c19899e67f523b5d98db) The PostgreSQL workflow schema moves to revision 4, which adds the tables of fair scheduling: `nodes` (one row per
  node of the scope tree, under each priority band), `scopes` (the policy of one scope path in every band),
  `constraints` (shared limits that are not tenants), `runs.priority`, and each job's leaf, lane, class, demand, cost
  and constraint keys. Drain workers and call `migrate()` to upgrade. The upgrade turns a stored
  scope that breaks the scope path rules, such as `a//b`, into one percent-encoded segment (`a%2F%2Fb`). It stops with
  `scope_invalid` or `scope_conflict`, and changes nothing, when a scope has no valid form or its escaped form is already
  in use by a run with the same key. Claims do not use the new tables yet.
- [8a78e55](https://github.com/okikio/utils/commit/8a78e553a5a8c0748842440711bef092532a4f9d) `@okikio/sql` splits into a dialect-neutral core and one entry point per SQL dialect. `@okikio/sql` keeps expressions, conditions, tables, scope checks and the executor port; `@okikio/sql/postgres` adds PostgreSQL statements, types, the `fn` catalog, `json`, DDL and triggers; and the Postgres.js binding moves to `@okikio/sql/postgres/postgresjs`. Every type, table and expression knows its dialect, and mixing two dialects throws. Statements now enforce tabular scope: an expression's type names the tables, aliases and named rows it reads, and a statement that reads a source it does not define fails to type-check and throws when built. Correlated subqueries pass their outer columns up; named subqueries, unions, constraints and triggers must stay within their own sources. `collate` and `later` are functions of the PostgreSQL entry point, and a NULL value is written `cast(null as type)`.
- [3f45ba0](https://github.com/okikio/utils/commit/3f45ba0863b93a07363cc0e0747b1371cd3de444) The PostgreSQL workflow store keeps a compute node's `capacity` as unit rows in a new `capacity` table (schema revision
  5). A claim locks free units with `FOR UPDATE SKIP LOCKED`, so hosts under one shared node claim at the same time
  instead of waiting for one capacity check, and the per-claim count of running jobs is gone. A unit is free again as soon
  as its job is no longer claimed, so no other operation writes to it. Registration refuses a compute capacity above
  65,536 units. Drain workers and call `migrate()` to upgrade; workers fill the units when they register again.
- Updated dependencies: @okikio/capability (npm)@0.0.1-beta, @okikio/collection (npm)@0.0.1-beta, @okikio/context (npm)@0.0.1-beta, @okikio/dispose (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/result (npm)@0.0.1-beta, @okikio/scheduler (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/sql (npm)@0.0.1-beta, @okikio/telemetry (npm)@0.0.1-beta, @okikio/workflow (npm)@0.0.1-beta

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

- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Request activities and child workflows through context triggers, including background acceptance through effects. Add
  standard latest-value progress reports, direct typed resource definitions, and durable cleanup registrations. Reuse
  process and thread providers for saved activity execution. Cover service integration, worker crashes, cleanup,
  cancellation, and operator repair with PostgreSQL container scenarios.

### Patch changes

- Updated dependencies: @okikio/capability@1.0.0, @okikio/collection@1.0.0, @okikio/context@1.0.0, @okikio/dispose@0.1.0, @okikio/duration@0.1.0, @okikio/result@1.0.0, @okikio/scheduler@1.0.0, @okikio/schema@1.0.0, @okikio/telemetry@0.1.0, @okikio/workflow@1.0.0
