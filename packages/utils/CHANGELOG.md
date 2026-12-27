# @okikio/utils

## 0.3.0 — 2026-12-27

### Minor changes

- [d5b13df1](https://github.com/okikio/utils/commit/d5b13df1bc07b5403f3deea1f854ccf6a821cde2) Keep a work queue in SQLite with `@okikio/storage/queue/sqlite`. It takes any connection with `prepare()`, such as `node:sqlite`, `bun:sqlite`, Cloudflare D1 or a connection made for `@okikio/opfs`. Each change is one statement, so the host needs no transactions.

### Patch changes

- Updated dependencies: @okikio/activity (npm)@0.1.5, @okikio/authz (npm)@0.1.5, @okikio/capability (npm)@0.2.1, @okikio/collection (npm)@0.1.5, @okikio/context (npm)@0.1.5, @okikio/env (npm)@0.1.5, @okikio/format (npm)@0.1.5, @okikio/hash (npm)@0.1.5, @okikio/hono (npm)@0.1.5, @okikio/http (npm)@0.1.5, @okikio/input (npm)@0.1.5, @okikio/pool (npm)@0.1.5, @okikio/query (npm)@0.2.1, @okikio/result (npm)@0.1.5, @okikio/runtime (npm)@0.1.5, @okikio/scheduler (npm)@0.1.5, @okikio/schema (npm)@0.1.5, @okikio/server (npm)@0.1.5, @okikio/storage (npm)@0.3.0, @okikio/streams (npm)@0.1.5, @okikio/task (npm)@0.1.5, @okikio/telemetry (npm)@0.1.5, @okikio/worker (npm)@0.1.5, @okikio/workflow (npm)@0.1.5

## 0.2.0 — 2026-12-22

### Minor changes

- [896bc505](https://github.com/okikio/utils/commit/896bc505c6deaf4a580544c27492be9a8e2dca1e) Add typed query selections that preserve missing values, meter archives that retain their saved definitions, and bounded reports over measured observations. The Utils umbrella exposes the focused entry points.

### Patch changes

- Updated dependencies: @okikio/activity (npm)@0.1.4, @okikio/authz (npm)@0.1.4, @okikio/capability (npm)@0.2.0, @okikio/collection (npm)@0.1.4, @okikio/context (npm)@0.1.4, @okikio/env (npm)@0.1.4, @okikio/format (npm)@0.1.4, @okikio/hash (npm)@0.1.4, @okikio/hono (npm)@0.1.4, @okikio/http (npm)@0.1.4, @okikio/input (npm)@0.1.4, @okikio/pool (npm)@0.1.4, @okikio/query (npm)@0.2.0, @okikio/result (npm)@0.1.4, @okikio/runtime (npm)@0.1.4, @okikio/scheduler (npm)@0.1.4, @okikio/schema (npm)@0.1.4, @okikio/server (npm)@0.1.4, @okikio/sql (npm)@0.1.3, @okikio/storage (npm)@0.2.0, @okikio/streams (npm)@0.1.4, @okikio/task (npm)@0.1.4, @okikio/telemetry (npm)@0.1.4, @okikio/worker (npm)@0.1.4, @okikio/workflow (npm)@0.1.4

## 0.1.3 — 2026-12-18

### Patch changes

- Updated dependencies: @okikio/activity (npm)@0.1.3, @okikio/authz (npm)@0.1.3, @okikio/capability (npm)@0.1.3, @okikio/collection (npm)@0.1.3, @okikio/context (npm)@0.1.3, @okikio/env (npm)@0.1.3, @okikio/format (npm)@0.1.3, @okikio/hash (npm)@0.1.3, @okikio/hono (npm)@0.1.3, @okikio/http (npm)@0.1.3, @okikio/input (npm)@0.1.3, @okikio/pool (npm)@0.1.3, @okikio/query (npm)@0.1.3, @okikio/result (npm)@0.1.3, @okikio/runtime (npm)@0.1.3, @okikio/scheduler (npm)@0.1.3, @okikio/schema (npm)@0.1.3, @okikio/server (npm)@0.1.3, @okikio/sql (npm)@0.1.2, @okikio/storage (npm)@0.1.3, @okikio/streams (npm)@0.1.3, @okikio/task (npm)@0.1.3, @okikio/telemetry (npm)@0.1.3, @okikio/worker (npm)@0.1.3, @okikio/workflow (npm)@0.1.3

## 0.1.2 — 2026-12-18

### Patch changes

- [04a19617](https://github.com/okikio/utils/commit/04a19617b27414541c80bd35bfd87189dc2dada4) Expose the native Deno Runtime adapters and their umbrella subpaths from npm as well as JSR.
- Updated dependencies: @okikio/activity (npm)@0.1.2, @okikio/authz (npm)@0.1.2, @okikio/capability (npm)@0.1.2, @okikio/collection (npm)@0.1.2, @okikio/context (npm)@0.1.2, @okikio/env (npm)@0.1.2, @okikio/format (npm)@0.1.2, @okikio/hash (npm)@0.1.2, @okikio/hono (npm)@0.1.2, @okikio/http (npm)@0.1.2, @okikio/input (npm)@0.1.2, @okikio/pool (npm)@0.1.2, @okikio/query (npm)@0.1.2, @okikio/result (npm)@0.1.2, @okikio/runtime (npm)@0.1.2, @okikio/scheduler (npm)@0.1.2, @okikio/schema (npm)@0.1.2, @okikio/server (npm)@0.1.2, @okikio/storage (npm)@0.1.2, @okikio/streams (npm)@0.1.2, @okikio/task (npm)@0.1.2, @okikio/telemetry (npm)@0.1.2, @okikio/worker (npm)@0.1.2, @okikio/workflow (npm)@0.1.2

## 0.1.1 — 2026-12-18

### Patch changes

- [2836c259](https://github.com/okikio/utils/commit/2836c259dcbbac6c8defb41157ee15e4e87004ff) Show a concise description on npm so readers can tell what this package does before opening its README.
- Updated dependencies: @okikio/activity (npm)@0.1.1, @okikio/authz (npm)@0.1.1, @okikio/capability (npm)@0.1.1, @okikio/collection (npm)@0.1.1, @okikio/context (npm)@0.1.1, @okikio/dispose (npm)@0.1.1, @okikio/duration (npm)@0.1.1, @okikio/env (npm)@0.1.1, @okikio/format (npm)@0.1.1, @okikio/hash (npm)@0.1.1, @okikio/hono (npm)@0.1.1, @okikio/http (npm)@0.1.1, @okikio/input (npm)@0.1.1, @okikio/pool (npm)@0.1.1, @okikio/query (npm)@0.1.1, @okikio/result (npm)@0.1.1, @okikio/runtime (npm)@0.1.1, @okikio/scheduler (npm)@0.1.1, @okikio/schema (npm)@0.1.1, @okikio/server (npm)@0.1.1, @okikio/sql (npm)@0.1.1, @okikio/storage (npm)@0.1.1, @okikio/streams (npm)@0.1.1, @okikio/task (npm)@0.1.1, @okikio/telemetry (npm)@0.1.1, @okikio/worker (npm)@0.1.1, @okikio/workflow (npm)@0.1.1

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

- [2618b5e3](https://github.com/okikio/utils/commit/2618b5e3c92548f3eaf17e5eafcd5f89fed73785) Add entry points that pin one hash backend with no fallback: `/packed` (the WebAssembly module embedded in the JavaScript), `/native` (`node:crypto`), `/portable` (pure JavaScript) and `/web` (Web Crypto, asynchronous), beside the existing `/wasm`. Export the raw modules as `@okikio/hash/wasm/<family>.wasm` for hosts and bundlers that import WebAssembly directly. Add KMAC128 and KMAC256 to the `sha3` family.

  The `fast` family loads a second build that uses the WebAssembly wide-arithmetic feature where the host has it (Bun, Firefox 155). rapidhash runs 5 to 7 times faster there, and short XXH3 inputs up to 2.6 times faster. Results are the same. The raw build is exported as `@okikio/hash/wasm/fast-wide.wasm`.
- [fba909bc](https://github.com/okikio/utils/commit/fba909bc56571cfaf0bd9e2bc50f0bcd67eedd49) The PostgreSQL workflow store also runs on any `@okikio/sql` database, such as a node-postgres pool bound with `@okikio/sql/postgres/pg`. `open`, `begin`, `inspector`, `migrationStatus`, `planMigrations` and `migrate` accept it alongside a Postgres.js pool. Domain SQL then receives an `Executor`, and workers poll, since the port has no `LISTEN`; `notifications: true` throws for such a database. A Postgres.js pool behaves as before.
- [226601a9](https://github.com/okikio/utils/commit/226601a967eac65a34762ffa5068c9911f7d5e58) `@okikio/schema/contract` exports bundles. `bundle()` writes an index with a SHA-256 digest of the canonical JSON of each
  contract, and `verify()` checks a bundle read back from files. `derive()` builds the cases of a newer writer (an unknown
  field and an unknown open enum value), and `document()` now runs them. `diff()` classifies each change as additive,
  deprecating or breaking.
- [ea5228e8](https://github.com/okikio/utils/commit/ea5228e8b990585ac6b8aa7b8516a8912fdb3768) Use `@okikio/capability/effect/export` to export portable contracts for other languages: the effect envelope, the
  meter reading and the session reference and policy. `effects(definitions)` builds one envelope contract per effect. The
  meter timestamp now uses the named rule `rfc3339-instant`, which accepts and rejects the same values as before. The
  session policy default of `maximumBorrows` is now the constant `1`, so other languages apply the same default.
- [e9a310e6](https://github.com/okikio/utils/commit/e9a310e605928e95c735ab9d69b225d3885ea8bc) Use usage.settle() to retain measurements when work fails. A failed final reading leaves the original outcome available.
- [d33c7739](https://github.com/okikio/utils/commit/d33c773954105601432725da5cafe0122fd47129) CRC-32/ISO-HDLC runs on the host's built-in `zlib.crc32()` where it exists (Node.js, Deno and Bun). It uses the CPU's carry-less multiply: 5 to 99 GB/s at 1 MiB, against about 2 GB/s for WebAssembly. The automatic entry uses it from 4 KiB in Deno and Node and from 512 B in Bun, where it beats the module, and for incremental states. A new `@okikio/hash/checksum/native` path runs it alone.
- [9b7535a8](https://github.com/okikio/utils/commit/9b7535a83989e989146f3120786b560b489ca80c) Use `@okikio/schema/wire` to read stored and wire data without breaking on schema changes. `wire.object()` keeps
  unknown fields. `wire.versioned()` reads every published revision, migrates it to the latest and writes only declared
  fields. `wire.deprecated()` marks a field that is still read but no longer written. The default object policy of
  `@okikio/schema` does not change.
- [cec582e1](https://github.com/okikio/utils/commit/cec582e1b2179d17e764f590b8cc7f58ba3a1334) Skip rate timers for requests that need a lease release or a policy change. Recompute the next due time when the queue changes.
- [cf17e2da](https://github.com/okikio/utils/commit/cf17e2dad7a18825705e38afb6a46483733381fe) Install the runtime dependencies of Server and Workflow directly. Query uses the SQL dialect for quoted identifiers and numbered parameters. PostgreSQL names over 63 bytes and malformed Unicode now fail before execution.
- [4d4f4d3f](https://github.com/okikio/utils/commit/4d4f4d3f64b9293311b7d009f426b632dc933f69) Insert and update rows leave out columns marked `.computed()` or `.identity()` and reject unknown keys, so these mistakes fail to type-check instead of failing when the statement is built.
- [cfd25570](https://github.com/okikio/utils/commit/cfd25570e4853fb2c08bfbaa877b9fc1bb2f1389) Parse robots.txt and match URLs through the new format subpath. Support wildcard precedence and normalized URL escapes while retaining the original directives and Sitemap declarations.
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
- [b148b0ce](https://github.com/okikio/utils/commit/b148b0ce411a92087f06bb80c909ae085fd66725) Work beside Drizzle. The new `@okikio/sql/postgres/drizzle` entry point turns a Drizzle table into a table definition with `table(drizzleTable, getTableConfig)`, keeping keys, database names, NULL rules, defaults, identity and generated columns, enums, arrays, the primary key and Drizzle's `$defaultFn` and `$onUpdateFn`, in the types as well as at run time. Its `database` and `executor` run statements through Drizzle's `sql` tag and inside Drizzle transactions, and cancel by signal through the `pg` pool or Postgres.js client Drizzle sits on.
- [56d6c216](https://github.com/okikio/utils/commit/56d6c21692ae98c338812a688649b39e665c6245) Reject sparse arrays, undefined values and accessor properties before signing a contract digest.
- [3e3f6522](https://github.com/okikio/utils/commit/3e3f652242f99e0b776ce9bb489d72f45bd55d96) Keep migration steps and exported schemas consistent when the caller later edits its revision entries.
- [cbf579c8](https://github.com/okikio/utils/commit/cbf579c86c1bac277c9795f8fc27beac67fe45f5) New `@okikio/sql` package: typed PostgreSQL tables, expressions and statements without SQL strings. Tables are defined once and give typed column expressions, `create table` statements and indexes. `select`, `insert`, `update` and `delete` compile to `$1` text with values and to template pieces, so Postgres.js, pg, Drizzle, Kysely and Prisma can all run them through a one-method executor. Each type fixes how its value is sent and read, so every client returns the same values. `render` and `describe` let tests compare statements with committed SQL and with an installed schema. Named subqueries, `update … from`, `delete … using`, `insert … select`, filtered counts and row numbers keep multi-step work in one statement. An executor can cancel a statement through an abort signal, and a database can open a transaction at a chosen isolation level. `choose` writes `case`, `distinct` and `same` compare with NULL as a value, and `aggregate` embeds a one-row aggregate subquery. `trigger` builds trigger functions and triggers from typed steps, and the DDL helpers add `bigserial` and `gin` indexes, backfilled columns, `set not null` and replaced checks.
- [e2e03e9d](https://github.com/okikio/utils/commit/e2e03e9d2ed9851a51de01aea26defcaf912ee2c) Add `@okikio/hash/<family>/static` for hosts that allow only statically analyzable imports and refuse to compile WebAssembly at runtime, such as Cloudflare Workers. Import the family's `.wasm` file with your bundler (Wrangler and the Cloudflare Vite plugin turn it into a `WebAssembly.Module`) and pass it to `ready()`. The entry point has no `import()`, `import.meta`, `fetch`, embedded module or runtime compile, and refuses bytes and URLs. The default family paths stay dynamic and unchanged. They now look up `node:crypto` on first use instead of at import.
- [521335ac](https://github.com/okikio/utils/commit/521335ac64d372cc375876de4b2c12bee72dac04) Use `controls: 'verify'` in `replay.check()` to check saved steps inside successful parallel and mapped branches.
  The check rejects an opaque race, retry or unsuccessful control. The default still returns saved control results.
  Local branches now finish their deferred work before returning or starting the next retry attempt.
- [b36613ef](https://github.com/okikio/utils/commit/b36613ef6541e0ab1228d970bc9058da3e48e326) Use `@okikio/runtime/usage` to read the CPU, memory, storage I/O and network usage of a process or of its cgroup on
  Linux. Every counter is an exact bigint, or `'unavailable'` when the host cannot read it. `measure()` wraps one call,
  `delta()` subtracts two readings and `sample()` reads on an interval until a context ends.
- [9b10fdbc](https://github.com/okikio/utils/commit/9b10fdbcb8bdf05ac1ceeb4b349d68cdef6bbbab) The PostgreSQL workflow store checks scope and constraint limits in its fair claim. `configureScope(scope, policy)`
  sets a scope's `weight`, `maxActive`, start `rate`, `topBand` and `paused`; a limit applies to the scope's whole subtree
  in every band. `configureConstraint(key, policy)` sets `maxActive`, `rate` and `paused` for a shared key such as
  `host:example.com`, which a job names in `constraints`. Active counts are read from the jobs table, so a settled or
  recovered job frees its place at once.
- Publish the first test release on npm and JSR.
- [5fe9b4f0](https://github.com/okikio/utils/commit/5fe9b4f08e2b559de1f31799ce2e79d76e2781d9) Add `@okikio/hash/<family>/shared`: a pool of workers, built on `@okikio/worker/thread`, that hashes many inputs in parallel. `open(ctx, { workers })` starts the pool, and `many(ctx, name, inputs, options)` returns one digest per input, in order. A batch crosses to a worker as one buffer plus offsets, and inputs that are all views of one `SharedArrayBuffer` are not copied. `hash()` splits one BLAKE3 input of 1 MiB or more into subtrees across the workers and merges their chaining values, with the same digest as one pass.

  Short outputs (up to 64 bytes) from the family entry points are now views into a shared 8 KiB slab, as Node.js `Buffer` pools do. Deno allocates every typed array off the JavaScript heap, for about 800 ns; a 64-byte SHA-256 call there drops from 1.8 to 0.55 µs. Copy such an output with `slice()` before transferring its buffer. The pure JavaScript CRC-32 now uses slicing-by-8 and runs 50 to 80 times faster.
- [9ac02d6f](https://github.com/okikio/utils/commit/9ac02d6f83be40e40d7d58eedf4e77106d57af30) PostgreSQL workflow claims and submissions no longer hold a lock for the whole namespace. A claim now waits only for
  claims by hosts that share a compute node with a declared capacity. The unique dedupe index decides duplicate
  submissions, and a root run waits only for other roots of the same policy while it checks pending-root limits.
  Registration locks each compute node it saves instead of the namespace.
- [47a07146](https://github.com/okikio/utils/commit/47a07146a5bc18484983ff8a1cb0562e1ce16251) Reject raw tab, carriage-return and line-feed characters in HTTP client paths before Fetch can normalize them.
  Read the path once so a caller header getter cannot replace the validated destination. The same admission applies
  to decoded requests, transferred response bodies and streaming responses.
- [adaef481](https://github.com/okikio/utils/commit/adaef481cba7c378045c42c4cdf03cb8aab7cb84) `service.openapi()` now writes an operation's requirements under the `x-okikio-requirements` extension key. The old
  key named another project. Read the new key in tools that consume the generated document:

  ```ts
  const document = await service.openapi(compiled, { title: 'Widgets', version: '1.0.0' });
  const requirements = document.paths['/widgets/{widgetId}']?.get?.['x-okikio-requirements'];
  ```
- [0c90f1b1](https://github.com/okikio/utils/commit/0c90f1b1aa767b144f9c88772d5ebbfb42f2268b) Add load, starvation and recovery checks for the fair claim of the PostgreSQL workflow store, and a
  `mise run bench:fairness` benchmark of its load scenarios with a first local report.
- [6032ac01](https://github.com/okikio/utils/commit/6032ac01f54ef97a851f32d588fdcb5a49b5ee59) New `@okikio/sql/postgres/pg` binds a node-postgres pool to the `Database` port. A statement run with a `signal` is cancelled through `pg_cancel_backend` on a second connection and rejects with the abort reason, and `begin(work, { isolation })` opens a transaction at a chosen level. Drizzle, Kysely, TypeORM, Sequelize, knex and MikroORM users can pass the `pg` pool they already have.
- [622ce326](https://github.com/okikio/utils/commit/622ce326c55ed07d74fba5a236f97c6a1e03aa01) Preserve every row in inserts that use only database defaults, including identity, generated and zero-column tables.
  Generate valid table definitions for reserved or colliding binding names and catalog text containing comment terminators
  or line breaks, while preserving the database identifiers and columns named `__proto__`. Custom types named
  `constructor`, `__proto__` or `toString` keep their schema-qualified codecs instead of selecting inherited object
  properties. Accept both supported Temporal constructor families.
  The Drizzle adapter now uses update factories for inserts only when no database or application default exists.

  PostgreSQL state saves explicitly select READ COMMITTED isolation through the generic database adapter. Competing
  versioned saves return one successful replacement and one conflict even when the pool defaults to stronger isolation.
- [4c8261eb](https://github.com/okikio/utils/commit/4c8261eb36614aefd2453aba5078e8aa2e9d45af) Export the integer and decimal meter kinds as portable contracts.

  - `@okikio/schema/contract` adds the named rule `integer-string` and its reader `integer()`. The rule `decimal-string`
    accepts the optional limits `digits` (all digits) and `scale` (digits after the point), as in
    `contract.decimal({ digits: 38, scale: 2 })`.
  - `@okikio/capability/effect/meter/schema` checks integer and decimal values with these named rules instead of a
    pattern and a closure, so the schemas export to other languages. The accepted values do not change.
  - `@okikio/capability/effect/export` adds the contracts `capability.meter.reading.integer` and
    `capability.meter.reading.decimal`, and `meters(definitions)`, which builds one reading contract per meter with its
    own value kind and scale.
- [b4d02394](https://github.com/okikio/utils/commit/b4d02394da6696e1bfa60c2db854a006547f3f4f) Keep valid quantities when an attribute is missing or invalid. Group excess values without overwriting the raw observation. Convert stored integers to exact report values with meter.observation().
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
- [29168459](https://github.com/okikio/utils/commit/2916845908e31fcf765bb15ea3e7daa7b4ef1a5f) Project JSON Schema for objects, arrays and nullable codecs in both directions. Optional object fields can be absent. Unsupported child conversions still fail explicitly.
- [bf7b0ff7](https://github.com/okikio/utils/commit/bf7b0ff7c1e495d2707582366c8768d0c1d6a359) Declare `value: 'integer'` or `value: 'decimal'` on a meter to keep its readings exact. An integer above 2^53 and every
  decimal travel as base-10 text with `revision: 2`. Use `meter.value()` to read the exact bigint or decimal text. A meter
  without a value kind keeps plain numbers, so stored readings keep their meaning.
- [c8c270e0](https://github.com/okikio/utils/commit/c8c270e07fe6f1482b335a527291e55a93df3985) The PostgreSQL workflow store has audited operator controls. `drainHost(id, audit)` stops new claims on a host.
  `rerun(ref, audit)` accepts a new run like a root run that ended. `promote(ref, job, band, audit)` moves a ready job to
  another band. `cancelWhere(filter, options)` cancels up to 1000 unfinished runs under a scope prefix, and only counts
  them with `dryRun`. `configureScope` and `configureConstraint` take an optional `audit` and now return the new
  `revision`. Each control writes its audit row in the same transaction as the change. When the caller passes the revision
  it last read, the control fails with `control_conflict` if it changed since.
- [3f45ba08](https://github.com/okikio/utils/commit/3f45ba0863b93a07363cc0e0747b1371cd3de444) The PostgreSQL workflow store keeps a compute node's `capacity` as unit rows in a new `capacity` table (schema revision
  5). A claim locks free units with `FOR UPDATE SKIP LOCKED`, so hosts under one shared node claim at the same time
  instead of waiting for one capacity check, and the per-claim count of running jobs is gone. A unit is free again as soon
  as its job is no longer claimed, so no other operation writes to it. Registration refuses a compute capacity above
  65,536 units. Drain workers and call `migrate()` to upgrade; workers fill the units when they register again.
- [cc0ebb0f](https://github.com/okikio/utils/commit/cc0ebb0fc60c127499618e9f9614d2af7e8dd6ec) Use `@okikio/schema/contract` to export a schema as a portable contract. `define()` names a schema with an id and a
  major version and adds limits and shared cases. The `portable` profile fails the export at a closure default, a refine,
  a transform, a guard or `unknown()`. Named rules (`instant()`, `safeInteger()`, `decimal()`, `length()`, `json()` and
  `open()`) replace those closures. `schema.defaults()` also accepts a constant JSON value, which the input projection
  carries as `default`.
- [0396bfbb](https://github.com/okikio/utils/commit/0396bfbba751b9fd8d586737e093c9cd5cf8569d) Use `@okikio/http/client` to call an upstream without a service definition. The client preserves the caller's
  cancellation reason, bounds JSON response reads, and keeps a request deadline active through streaming when selected.
- [eae0b75a](https://github.com/okikio/utils/commit/eae0b75a76e7744a3a69bd10878b3860ec44139f) Work beside Kysely. The new `@okikio/sql/postgres/kysely` entry point runs statements through Kysely's `sql` tag and inside Kysely transactions, at a chosen isolation level, and cancels by signal through Kysely 0.29's abort support.
- [c2303ea2](https://github.com/okikio/utils/commit/c2303ea2892f9ebb704ca91eed2b79ec283c3551) Declare `attributes` on a meter to give each reading attribute one name, type and cardinality. A missing required
  attribute or a wrong type rejects the reading. Unknown attributes stay and cause one warning. A `low` attribute keeps
  at most `limit` distinct values per hour. Use `meter.readAttributes()` to copy deprecated names to their replacements,
  and `meter.groupAttributes()` to get the attributes a rollup may group by.
- [438cdddc](https://github.com/okikio/utils/commit/438cdddc555251fd44f1e03e2bdc5016bb92dac3) Keep the minimum delay between recovery scans, including after a failed scan or an immediate request for more work.
- [7a6c44d8](https://github.com/okikio/utils/commit/7a6c44d8e52339c1be8ac05d58c9e65522b82776) The worker-pool entry of each hash family is now `/pool` instead of `/shared`. The name says what the entry gives you:
  a pool of workers, each with the family's WebAssembly module. Change the import path; the API is the same.

  ```ts ignore
  // before: import { open } from '@okikio/hash/blake/shared';
  import * as context from '@okikio/context';
  import { open } from '@okikio/hash/blake/pool';

  await using ctx = context.create({ id: 'hashes' });
  await using pool = open(ctx, { workers: 4 });
  const digests = await pool.many(ctx, 'blake3', ['a', 'b', 'c']);
  ```

  `@okikio/utils/hash/<family>/pool` replaces `@okikio/utils/hash/<family>/shared` in the same way. The other subpaths
  do not change. Inside the package, each family's files now sit in one folder (`blake/mod.ts`, `blake/wasm.ts`,
  `blake/pool.ts`, and so on), and the Rust source of the WebAssembly modules is in `packages/hash/rust/`. The module
  bytes are unchanged.
- Parse stylesheets and read their referenced resources, custom properties, media features and pseudo-classes through the CSS subpath. Import references identify the stylesheet target and keep its first source location.
- [a742476e](https://github.com/okikio/utils/commit/a742476e1699ab0afc0af573285cb81a21d6d06a) Use `store.fanout` in a PostgreSQL activity to admit up to sixteen named successors together. Repeating the
  same event and routing plan on a replacement worker returns the original run references. Keep the routing
  version and inputs available for retries. A changed plan fails with `receipt_conflict`.
- [47a07146](https://github.com/okikio/utils/commit/47a07146a5bc18484983ff8a1cb0562e1ce16251) Select successful responses by their declared status and media type. Preserve ordinary JSON fields named `meta` and
  `data`; unwrap only an explicit data envelope, a timestamped response or a page. Producers that attach occurrence
  metadata must declare `envelope: 'data'` for clients that read that envelope.

  Response and problem-extension validation failures now throw `ProtocolError` with the observed HTTP status and
  the original cause. Fetch failures and caller cancellation keep their original errors. The installed consumer checks
  cover direct and umbrella imports, the HTTP producer, declared envelopes, timestamps and pages.
- [8a17d977](https://github.com/okikio/utils/commit/8a17d97722cd342e0b7e2edc82e30c9ab7c950f9) A full remote engine no longer prevents another engine or local activity from claiming jobs. Reservations cover preflight through cleanup.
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
- [c31fb64c](https://github.com/okikio/utils/commit/c31fb64c180caaf32b2bfc6631818f14a17cb9a0) Usage counters include their original interval and source scope. Use standard.usageBatch() to recover the accepted prefix after a delivery error.
- [e7700822](https://github.com/okikio/utils/commit/e7700822a605b5a246c25f02b3da1caf611944ca) Use `@okikio/telemetry/progress` to report progress as telemetry. `report()` sends a progress event, `stage()` opens a
  span per stage so a trace keeps the order of stages, and `latest()` keeps only the newest snapshot per run and job
  under a byte budget.
- [c15c562d](https://github.com/okikio/utils/commit/c15c562d3fc38e4622af53d63427173df54b7390) Adopt PostgreSQL schemas made elsewhere. `sql.schema(name, { owned: false })` marks a schema whose tables can be queried but not changed by the schema statements. Columns gain `.named()` for a different database name, `.computed()` for a column the database writes, and `.onInsert()` and `.onUpdate()` for values the application owns, such as Sequelize's `createdAt` or Prisma's `@updatedAt`. The new `@okikio/sql/postgres/adopt` entry point reads tables, views, composite types, enums and primary keys from the catalog (`inspect`), writes table definitions from them (`generate`), and compares definitions with the live database (`drift`), reporting wrong types, NULL rules, missing defaults and columns, and database-written columns. `types.custom` reads and writes any other type as text.
- [0d264cd4](https://github.com/okikio/utils/commit/0d264cd419c7b3bd48978d04049d8bf4c2a01904) Workers claim up to 16 jobs per transaction through the new optional `ExecutionStore.takeBatch()`, which the
  PostgreSQL store implements. It never takes more than the free slots of the host and its compute ancestors. Host
  renewal and recovery now run on their own timers, so they no longer delay claims. A notification wakes the worker after
  a further 5 ms, so a burst of inserts causes one scan. A PostgreSQL store opened without notifications reports a
  `workflow.notifications` warning notice.
- [5908ef7a](https://github.com/okikio/utils/commit/5908ef7a0a61de94b9b5366ae679df0c0c425a85) Use `@okikio/capability/effect/meter/standard` for the standard usage meters: CPU, memory peak, storage, network, wall
  time and queue wait. `standard.usage()` records one reading per available counter of a `@okikio/runtime/usage` delta.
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
- Updated dependencies: @okikio/activity (npm)@0.1.0, @okikio/authz (npm)@0.1.0, @okikio/capability (npm)@0.1.0, @okikio/collection (npm)@0.1.0, @okikio/context (npm)@0.1.0, @okikio/dispose (npm)@0.1.0, @okikio/duration (npm)@0.1.0, @okikio/env (npm)@0.1.0, @okikio/format (npm)@0.1.0, @okikio/hash (npm)@0.1.0, @okikio/hono (npm)@0.1.0, @okikio/http (npm)@0.1.0, @okikio/input (npm)@0.1.0, @okikio/pool (npm)@0.1.0, @okikio/query (npm)@0.1.0, @okikio/result (npm)@0.1.0, @okikio/runtime (npm)@0.1.0, @okikio/scheduler (npm)@0.1.0, @okikio/schema (npm)@0.1.0, @okikio/server (npm)@0.1.0, @okikio/sql (npm)@0.1.0, @okikio/storage (npm)@0.1.0, @okikio/streams (npm)@0.1.0, @okikio/task (npm)@0.1.0, @okikio/telemetry (npm)@0.1.0, @okikio/worker (npm)@0.1.0, @okikio/workflow (npm)@0.1.0
- Updated dependencies: @okikio/activity (npm)@0.0.1-beta.2, @okikio/authz (npm)@0.0.1-beta.2, @okikio/capability (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/env (npm)@0.0.1-beta.2, @okikio/format (npm)@0.0.1-beta.2, @okikio/hash (npm)@0.0.1-beta.2, @okikio/hono (npm)@0.0.1-beta.2, @okikio/http (npm)@0.0.1-beta.2, @okikio/input (npm)@0.0.1-beta.2, @okikio/pool (npm)@0.0.1-beta.2, @okikio/query (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/runtime (npm)@0.0.1-beta.2, @okikio/scheduler (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/server (npm)@0.0.1-beta.2, @okikio/storage (npm)@0.1.0-beta.1, @okikio/streams (npm)@0.0.1-beta.2, @okikio/task (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2, @okikio/worker (npm)@0.0.1-beta.2, @okikio/workflow (npm)@0.1.0-beta.1

## 0.1.0-beta.1 — 2026-12-16

### Minor changes

- [fcc5618](https://github.com/okikio/utils/commit/fcc561871925310714d90223de04f488c5b15eae) PostgreSQL workers now leave work queued for a worker that accepts its original policy. Drain workers and migrate
  to schema revision 7 before restarting them. Keep the original policy available until its runs and cleanup finish.

  Workers also avoid exceeding the JavaScript argument limit when one scope contains many sibling queues.
- [c0a6a5b](https://github.com/okikio/utils/commit/c0a6a5bf7c3ecf76061a8c49f8e2cd6d38e4c2bf) Keep PostgreSQL compute slots reserved when an external process outlives its worker. Drain workers and migrate
  to schema revision 8. Call `store.allocate` before launch and `store.confirmStopped` only after the provider
  has permanently stopped that launch. Inspect unresolved launches with `store.allocations`.

### Patch changes

- [0c90f1b](https://github.com/okikio/utils/commit/0c90f1b1aa767b144f9c88772d5ebbfb42f2268b) Add load, starvation and recovery checks for the fair claim of the PostgreSQL workflow store, and a
  `mise run bench:fairness` benchmark of its load scenarios with a first local report.
- Updated dependencies: @okikio/activity (npm)@0.0.1-beta.2, @okikio/authz (npm)@0.0.1-beta.2, @okikio/capability (npm)@0.0.1-beta.2, @okikio/collection (npm)@0.0.1-beta.2, @okikio/context (npm)@0.0.1-beta.2, @okikio/env (npm)@0.0.1-beta.2, @okikio/format (npm)@0.0.1-beta.2, @okikio/hash (npm)@0.0.1-beta.2, @okikio/hono (npm)@0.0.1-beta.2, @okikio/http (npm)@0.0.1-beta.2, @okikio/input (npm)@0.0.1-beta.2, @okikio/pool (npm)@0.0.1-beta.2, @okikio/query (npm)@0.0.1-beta.2, @okikio/result (npm)@0.0.1-beta.2, @okikio/runtime (npm)@0.0.1-beta.2, @okikio/scheduler (npm)@0.0.1-beta.2, @okikio/schema (npm)@0.0.1-beta.2, @okikio/server (npm)@0.0.1-beta.2, @okikio/storage (npm)@0.1.0-beta.1, @okikio/streams (npm)@0.0.1-beta.2, @okikio/task (npm)@0.0.1-beta.2, @okikio/telemetry (npm)@0.0.1-beta.2, @okikio/worker (npm)@0.0.1-beta.2, @okikio/workflow (npm)@0.1.0-beta.1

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

- Updated dependencies: @okikio/activity (npm)@0.0.1-beta.1, @okikio/authz (npm)@0.0.1-beta.1, @okikio/capability (npm)@0.0.1-beta.1, @okikio/collection (npm)@0.0.1-beta.1, @okikio/context (npm)@0.0.1-beta.1, @okikio/env (npm)@0.0.1-beta.1, @okikio/format (npm)@0.0.1-beta.1, @okikio/hash (npm)@0.0.1-beta.1, @okikio/hono (npm)@0.0.1-beta.1, @okikio/http (npm)@0.0.1-beta.1, @okikio/input (npm)@0.0.1-beta.1, @okikio/pool (npm)@0.0.1-beta.1, @okikio/query (npm)@0.0.1-beta.1, @okikio/result (npm)@0.0.1-beta.1, @okikio/runtime (npm)@0.0.1-beta.1, @okikio/scheduler (npm)@0.0.1-beta.1, @okikio/schema (npm)@0.0.1-beta.1, @okikio/server (npm)@0.0.1-beta.1, @okikio/storage (npm)@0.1.0-beta, @okikio/streams (npm)@0.0.1-beta.1, @okikio/task (npm)@0.0.1-beta.1, @okikio/telemetry (npm)@0.0.1-beta.1, @okikio/worker (npm)@0.0.1-beta.1, @okikio/workflow (npm)@0.1.0-beta

## 0.0.1-beta — 2026-12-13

### Patch changes

- Parse stylesheets and read their referenced resources, custom properties, media features and pseudo-classes
  through the CSS subpath. Import references identify the stylesheet target and keep its first source location.
- Parse robots.txt and match URLs through the new format subpath. Support wildcard precedence and normalized URL
  escapes while retaining the original directives and Sitemap declarations.
- Use `store.fanout` in a PostgreSQL activity to admit up to sixteen named successors together. Repeating the
  same event and routing plan on a replacement worker returns the original run references. Keep the routing
  version and inputs available for retries. A changed plan fails with `receipt_conflict`.
- [c8c270e](https://github.com/okikio/utils/commit/c8c270e07fe6f1482b335a527291e55a93df3985) The PostgreSQL workflow store has audited operator controls. `drainHost(id, audit)` stops new claims on a host.
  `rerun(ref, audit)` accepts a new run like a root run that ended. `promote(ref, job, band, audit)` moves a ready job to
  another band. `cancelWhere(filter, options)` cancels up to 1000 unfinished runs under a scope prefix, and only counts
  them with `dryRun`. `configureScope` and `configureConstraint` take an optional `audit` and now return the new
  `revision`. Each control writes its audit row in the same transaction as the change. When the caller passes the revision
  it last read, the control fails with `control_conflict` if it changed since.
- [4c8261e](https://github.com/okikio/utils/commit/4c8261eb36614aefd2453aba5078e8aa2e9d45af) Export the integer and decimal meter kinds as portable contracts.

  - `@okikio/schema/contract` adds the named rule `integer-string` and its reader `integer()`. The rule `decimal-string`
    accepts the optional limits `digits` (all digits) and `scale` (digits after the point), as in
    `contract.decimal({ digits: 38, scale: 2 })`.
  - `@okikio/capability/effect/meter/schema` checks integer and decimal values with these named rules instead of a
    pattern and a closure, so the schemas export to other languages. The accepted values do not change.
  - `@okikio/capability/effect/export` adds the contracts `capability.meter.reading.integer` and
    `capability.meter.reading.decimal`, and `meters(definitions)`, which builds one reading contract per meter with its
    own value kind and scale.
- [9b7535a](https://github.com/okikio/utils/commit/9b7535a83989e989146f3120786b560b489ca80c) Use `@okikio/schema/wire` to read stored and wire data without breaking on schema changes. `wire.object()` keeps
  unknown fields. `wire.versioned()` reads every published revision, migrates it to the latest and writes only declared
  fields. `wire.deprecated()` marks a field that is still read but no longer written. The default object policy of
  `@okikio/schema` does not change.
- [e9a310e](https://github.com/okikio/utils/commit/e9a310e605928e95c735ab9d69b225d3885ea8bc) Use usage.settle() to retain measurements when work fails. A failed final reading leaves the original outcome available.
- [cc0ebb0](https://github.com/okikio/utils/commit/cc0ebb0fc60c127499618e9f9614d2af7e8dd6ec) Use `@okikio/schema/contract` to export a schema as a portable contract. `define()` names a schema with an id and a
  major version and adds limits and shared cases. The `portable` profile fails the export at a closure default, a refine,
  a transform, a guard or `unknown()`. Named rules (`instant()`, `safeInteger()`, `decimal()`, `length()`, `json()` and
  `open()`) replace those closures. `schema.defaults()` also accepts a constant JSON value, which the input projection
  carries as `default`.
- [e0e16c4](https://github.com/okikio/utils/commit/e0e16c4c0cb4d8220a9ef57de8092a7505dd4b1e) New `@okikio/storage/workflow/postgres/admin` entry for a workflow UI. `routes({ inspector, store })` returns the
  inspector views and the audited operator controls as a plain route list, each with a method, path, permission and input
  schema. `handler(list, { authorize, actor })` serves the list as a Web Fetch handler, which Hono can mount with
  `app.mount('/admin', handler)`. Read routes need `workflow.read` and control routes need `workflow.control`. The
  application names the actor of each control, so a request body cannot choose it. The store type now declares `pause`
  and `resume` as always present.
- [e2e03e9](https://github.com/okikio/utils/commit/e2e03e9d2ed9851a51de01aea26defcaf912ee2c) Add `@okikio/hash/<family>/static` for hosts that allow only statically analyzable imports and refuse to compile WebAssembly at runtime, such as Cloudflare Workers. Import the family's `.wasm` file with your bundler (Wrangler and the Cloudflare Vite plugin turn it into a `WebAssembly.Module`) and pass it to `ready()`. The entry point has no `import()`, `import.meta`, `fetch`, embedded module or runtime compile, and refuses bytes and URLs. The default family paths stay dynamic and unchanged. They now look up `node:crypto` on first use instead of at import.
- [c15c562](https://github.com/okikio/utils/commit/c15c562d3fc38e4622af53d63427173df54b7390) Adopt PostgreSQL schemas made elsewhere. `sql.schema(name, { owned: false })` marks a schema whose tables can be queried but not changed by the schema statements. Columns gain `.named()` for a different database name, `.computed()` for a column the database writes, and `.onInsert()` and `.onUpdate()` for values the application owns, such as Sequelize's `createdAt` or Prisma's `@updatedAt`. The new `@okikio/sql/postgres/adopt` entry point reads tables, views, composite types, enums and primary keys from the catalog (`inspect`), writes table definitions from them (`generate`), and compares definitions with the live database (`drift`), reporting wrong types, NULL rules, missing defaults and columns, and database-written columns. `types.custom` reads and writes any other type as text.
- [9b10fdb](https://github.com/okikio/utils/commit/9b10fdbcb8bdf05ac1ceeb4b349d68cdef6bbbab) The PostgreSQL workflow store checks scope and constraint limits in its fair claim. `configureScope(scope, policy)`
  sets a scope's `weight`, `maxActive`, start `rate`, `topBand` and `paused`; a limit applies to the scope's whole subtree
  in every band. `configureConstraint(key, policy)` sets `maxActive`, `rate` and `paused` for a shared key such as
  `host:example.com`, which a job names in `constraints`. Active counts are read from the jobs table, so a settled or
  recovered job frees its place at once.
- [e017c91](https://github.com/okikio/utils/commit/e017c91aac1075d706ddbefb2e74356bca059765) Stored contracts now read tolerantly, so a newer writer that adds a field does not break an older reader during a
  rolling deploy. Meter readings and the new `EffectEncodedSchema` keep unknown fields. `placement.StoredSelectionSchema`
  reads saved placement with every rule of `SelectionSchema` but ignores unknown fields, and storage and the executor use
  it. Workflow inspection results drop unknown fields instead of rejecting them. Caller input stays strict.
- [226601a](https://github.com/okikio/utils/commit/226601a967eac65a34762ffa5068c9911f7d5e58) `@okikio/schema/contract` exports bundles. `bundle()` writes an index with a SHA-256 digest of the canonical JSON of each
  contract, and `verify()` checks a bundle read back from files. `derive()` builds the cases of a newer writer (an unknown
  field and an unknown open enum value), and `document()` now runs them. `diff()` classifies each change as additive,
  deprecating or breaking.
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
- [25ad884](https://github.com/okikio/utils/commit/25ad884f34ff4740c91b66ec33994807ab55fe40) Add `@okikio/scheduler/capacity/fair`, a capacity pool that serves waiting requests by `/` scope with the fair
  scheduler instead of in arrival order. A tenant that asks for many leases no longer makes other tenants wait behind
  all of them. Requests stay atomic, impossible requests fail before they wait, and cancellation removes a waiter.
  Scopes take weights, priority bands, `maxActive` and rate limits, and requests can name shared constraint keys.
- [3e3f652](https://github.com/okikio/utils/commit/3e3f652242f99e0b776ce9bb489d72f45bd55d96) Keep migration steps and exported schemas consistent when the caller later edits its revision entries.
- [cec582e](https://github.com/okikio/utils/commit/cec582e1b2179d17e764f590b8cc7f58ba3a1334) Skip rate timers for requests that need a lease release or a policy change. Recompute the next due time when the queue changes.
- [b148b0c](https://github.com/okikio/utils/commit/b148b0ce411a92087f06bb80c909ae085fd66725) Work beside Drizzle. The new `@okikio/sql/postgres/drizzle` entry point turns a Drizzle table into a table definition with `table(drizzleTable, getTableConfig)`, keeping keys, database names, NULL rules, defaults, identity and generated columns, enums, arrays, the primary key and Drizzle's `$defaultFn` and `$onUpdateFn`, in the types as well as at run time. Its `database` and `executor` run statements through Drizzle's `sql` tag and inside Drizzle transactions, and cancel by signal through the `pg` pool or Postgres.js client Drizzle sits on.
- [bf7b0ff](https://github.com/okikio/utils/commit/bf7b0ff7c1e495d2707582366c8768d0c1d6a359) Declare `value: 'integer'` or `value: 'decimal'` on a meter to keep its readings exact. An integer above 2^53 and every
  decimal travel as base-10 text with `revision: 2`. Use `meter.value()` to read the exact bigint or decimal text. A meter
  without a value kind keeps plain numbers, so stored readings keep their meaning.
- [cbf579c](https://github.com/okikio/utils/commit/cbf579c86c1bac277c9795f8fc27beac67fe45f5) New `@okikio/sql` package: typed PostgreSQL tables, expressions and statements without SQL strings. Tables are defined once and give typed column expressions, `create table` statements and indexes. `select`, `insert`, `update` and `delete` compile to `$1` text with values and to template pieces, so Postgres.js, pg, Drizzle, Kysely and Prisma can all run them through a one-method executor. Each type fixes how its value is sent and read, so every client returns the same values. `render` and `describe` let tests compare statements with committed SQL and with an installed schema. Named subqueries, `update … from`, `delete … using`, `insert … select`, filtered counts and row numbers keep multi-step work in one statement. An executor can cancel a statement through an abort signal, and a database can open a transaction at a chosen isolation level. `choose` writes `case`, `distinct` and `same` compare with NULL as a value, and `aggregate` embeds a one-row aggregate subquery. `trigger` builds trigger functions and triggers from typed steps, and the DDL helpers add `bigserial` and `gin` indexes, backfilled columns, `set not null` and replaced checks.
- [b36613e](https://github.com/okikio/utils/commit/b36613ef6541e0ab1228d970bc9058da3e48e326) Use `@okikio/runtime/usage` to read the CPU, memory, storage I/O and network usage of a process or of its cgroup on
  Linux. Every counter is an exact bigint, or `'unavailable'` when the host cannot read it. `measure()` wraps one call,
  `delta()` subtracts two readings and `sample()` reads on an interval until a context ends.
- [47a0714](https://github.com/okikio/utils/commit/47a07146a5bc18484983ff8a1cb0562e1ce16251) Select successful responses by their declared status and media type. Preserve ordinary JSON fields named `meta` and
  `data`; unwrap only an explicit data envelope, a timestamped response or a page. Producers that attach occurrence
  metadata must declare `envelope: 'data'` for clients that read that envelope.

  Response and problem-extension validation failures now throw `ProtocolError` with the observed HTTP status and
  the original cause. Fetch failures and caller cancellation keep their original errors. The installed consumer checks
  cover direct and umbrella imports, the HTTP producer, declared envelopes, timestamps and pages.
- [2618b5e](https://github.com/okikio/utils/commit/2618b5e3c92548f3eaf17e5eafcd5f89fed73785) Add entry points that pin one hash backend with no fallback: `/packed` (the WebAssembly module embedded in the JavaScript), `/native` (`node:crypto`), `/portable` (pure JavaScript) and `/web` (Web Crypto, asynchronous), beside the existing `/wasm`. Export the raw modules as `@okikio/hash/wasm/<family>.wasm` for hosts and bundlers that import WebAssembly directly. Add KMAC128 and KMAC256 to the `sha3` family.

  The `fast` family loads a second build that uses the WebAssembly wide-arithmetic feature where the host has it (Bun, Firefox 155). rapidhash runs 5 to 7 times faster there, and short XXH3 inputs up to 2.6 times faster. Results are the same. The raw build is exported as `@okikio/hash/wasm/fast-wide.wasm`.
- [24cb5f1](https://github.com/okikio/utils/commit/24cb5f19cd6db05691e8715f132d523eaab4e16a) The PostgreSQL workflow store now activates workflow runs in fair order across scopes, as it claims jobs. Ready runs
  are grouped by scope and band, and each activation walks the same tree by the activation pass `apass`, with cost 1.
  Before, an activation took the oldest ready run of the namespace.
- [47a0714](https://github.com/okikio/utils/commit/47a07146a5bc18484983ff8a1cb0562e1ce16251) Reject raw tab, carriage-return and line-feed characters in HTTP client paths before Fetch can normalize them.
  Read the path once so a caller header getter cannot replace the validated destination. The same admission applies
  to decoded requests, transferred response bodies and streaming responses.
- [ea5228e](https://github.com/okikio/utils/commit/ea5228e8b990585ac6b8aa7b8516a8912fdb3768) Use `@okikio/capability/effect/export` to export portable contracts for other languages: the effect envelope, the
  meter reading and the session reference and policy. `effects(definitions)` builds one envelope contract per effect. The
  meter timestamp now uses the named rule `rfc3339-instant`, which accepts and rejects the same values as before. The
  session policy default of `maximumBorrows` is now the constant `1`, so other languages apply the same default.
- [4d4f4d3](https://github.com/okikio/utils/commit/4d4f4d3f64b9293311b7d009f426b632dc933f69) Insert and update rows leave out columns marked `.computed()` or `.identity()` and reject unknown keys, so these mistakes fail to type-check instead of failing when the statement is built.
- [521335a](https://github.com/okikio/utils/commit/521335ac64d372cc375876de4b2c12bee72dac04) Use `controls: 'verify'` in `replay.check()` to check saved steps inside successful parallel and mapped branches.
  The check rejects an opaque race, retry or unsuccessful control. The default still returns saved control results.
  Local branches now finish their deferred work before returning or starting the next retry attempt.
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
- [56d6c21](https://github.com/okikio/utils/commit/56d6c21692ae98c338812a688649b39e665c6245) Reject sparse arrays, undefined values and accessor properties before signing a contract digest.
- [fba909b](https://github.com/okikio/utils/commit/fba909bc56571cfaf0bd9e2bc50f0bcd67eedd49) The PostgreSQL workflow store also runs on any `@okikio/sql` database, such as a node-postgres pool bound with `@okikio/sql/postgres/pg`. `open`, `begin`, `inspector`, `migrationStatus`, `planMigrations` and `migrate` accept it alongside a Postgres.js pool. Domain SQL then receives an `Executor`, and workers poll, since the port has no `LISTEN`; `notifications: true` throws for such a database. A Postgres.js pool behaves as before.
- [d33c773](https://github.com/okikio/utils/commit/d33c773954105601432725da5cafe0122fd47129) CRC-32/ISO-HDLC runs on the host's built-in `zlib.crc32()` where it exists (Node.js, Deno and Bun). It uses the CPU's carry-less multiply: 5 to 99 GB/s at 1 MiB, against about 2 GB/s for WebAssembly. The automatic entry uses it from 4 KiB in Deno and Node and from 512 B in Bun, where it beats the module, and for incremental states. A new `@okikio/hash/checksum/native` path runs it alone.
- [2916845](https://github.com/okikio/utils/commit/2916845908e31fcf765bb15ea3e7daa7b4ef1a5f) Project JSON Schema for objects, arrays and nullable codecs in both directions. Optional object fields can be absent. Unsupported child conversions still fail explicitly.
- [7a6c44d](https://github.com/okikio/utils/commit/7a6c44d8e52339c1be8ac05d58c9e65522b82776) The worker-pool entry of each hash family is now `/pool` instead of `/shared`. The name says what the entry gives you:
  a pool of workers, each with the family's WebAssembly module. Change the import path; the API is the same.

  ```ts ignore
  // before: import { open } from '@okikio/hash/blake/shared';
  import * as context from '@okikio/context';
  import { open } from '@okikio/hash/blake/pool';

  await using ctx = context.create({ id: 'hashes' });
  await using pool = open(ctx, { workers: 4 });
  const digests = await pool.many(ctx, 'blake3', ['a', 'b', 'c']);
  ```

  `@okikio/utils/hash/<family>/pool` replaces `@okikio/utils/hash/<family>/shared` in the same way. The other subpaths
  do not change. Inside the package, each family's files now sit in one folder (`blake/mod.ts`, `blake/wasm.ts`,
  `blake/pool.ts`, and so on), and the Rust source of the WebAssembly modules is in `packages/hash/rust/`. The module
  bytes are unchanged.
- [b1cbac0](https://github.com/okikio/utils/commit/b1cbac06856acada13cbae025a97914f185f87a8) `@okikio/sql` now reads the same values through PgBouncer, Supavisor, Neon, Supabase, TimescaleDB, Citus, ParadeDB, AlloyDB Omni, CockroachDB and YugabyteDB as through PostgreSQL. Floats are read as their exact bytes, timestamps, times and intervals as whole numbers of days and microseconds, so `extra_float_digits`, `DateStyle`, `IntervalStyle` and `TimeZone` no longer change a value; Supabase's `extra_float_digits = 0` used to round floats to 15 digits. A value that a read uses more than once is computed once. `integer` and `smallint` cast to `int4` and `int2`, `count` returns `int4`, and arithmetic keeps its left operand's type, so CockroachDB's 64-bit `int` cannot widen a result. The `pg` binding cancels with the protocol's cancel request, which poolers route to the right server, and falls back to `pg_cancel_backend`. The new `@okikio/sql/postgres/cockroach` entry point holds the types for CockroachDB, which lacks `float8send`. A row function names its columns, `sum` accepts nullable inputs, and decimals in scientific notation are read.
- Publish the first test release on npm and JSR.
- [5fe9b4f](https://github.com/okikio/utils/commit/5fe9b4f08e2b559de1f31799ce2e79d76e2781d9) Add `@okikio/hash/<family>/shared`: a pool of workers, built on `@okikio/worker/thread`, that hashes many inputs in parallel. `open(ctx, { workers })` starts the pool, and `many(ctx, name, inputs, options)` returns one digest per input, in order. A batch crosses to a worker as one buffer plus offsets, and inputs that are all views of one `SharedArrayBuffer` are not copied. `hash()` splits one BLAKE3 input of 1 MiB or more into subtrees across the workers and merges their chaining values, with the same digest as one pass.

  Short outputs (up to 64 bytes) from the family entry points are now views into a shared 8 KiB slab, as Node.js `Buffer` pools do. Deno allocates every typed array off the JavaScript heap, for about 800 ns; a 64-byte SHA-256 call there drops from 1.8 to 0.55 µs. Copy such an output with `slice()` before transferring its buffer. The pure JavaScript CRC-32 now uses slicing-by-8 and runs 50 to 80 times faster.
- [cf17e2d](https://github.com/okikio/utils/commit/cf17e2dad7a18825705e38afb6a46483733381fe) Install the runtime dependencies of Server and Workflow directly. Query uses the SQL dialect for quoted identifiers and numbered parameters. PostgreSQL names over 63 bytes and malformed Unicode now fail before execution.
- [c31fb64](https://github.com/okikio/utils/commit/c31fb64c180caaf32b2bfc6631818f14a17cb9a0) Usage counters include their original interval and source scope. Use standard.usageBatch() to recover the accepted prefix after a delivery error.
- [eae0b75](https://github.com/okikio/utils/commit/eae0b75a76e7744a3a69bd10878b3860ec44139f) Work beside Kysely. The new `@okikio/sql/postgres/kysely` entry point runs statements through Kysely's `sql` tag and inside Kysely transactions, at a chosen isolation level, and cancels by signal through Kysely 0.29's abort support.
- [6032ac0](https://github.com/okikio/utils/commit/6032ac01f54ef97a851f32d588fdcb5a49b5ee59) New `@okikio/sql/postgres/pg` binds a node-postgres pool to the `Database` port. A statement run with a `signal` is cancelled through `pg_cancel_backend` on a second connection and rejects with the abort reason, and `begin(work, { isolation })` opens a transaction at a chosen level. Drizzle, Kysely, TypeORM, Sequelize, knex and MikroORM users can pass the `pg` pool they already have.
- [e770082](https://github.com/okikio/utils/commit/e7700822a605b5a246c25f02b3da1caf611944ca) Use `@okikio/telemetry/progress` to report progress as telemetry. `report()` sends a progress event, `stage()` opens a
  span per stage so a trace keeps the order of stages, and `latest()` keeps only the newest snapshot per run and job
  under a byte budget.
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
- [c2303ea](https://github.com/okikio/utils/commit/c2303ea2892f9ebb704ca91eed2b79ec283c3551) Declare `attributes` on a meter to give each reading attribute one name, type and cardinality. A missing required
  attribute or a wrong type rejects the reading. Unknown attributes stay and cause one warning. A `low` attribute keeps
  at most `limit` distinct values per hour. Use `meter.readAttributes()` to copy deprecated names to their replacements,
  and `meter.groupAttributes()` to get the attributes a rollup may group by.
- [622ce32](https://github.com/okikio/utils/commit/622ce326c55ed07d74fba5a236f97c6a1e03aa01) Preserve every row in inserts that use only database defaults, including identity, generated and zero-column tables.
  Generate valid table definitions for reserved or colliding binding names and catalog text containing comment terminators
  or line breaks, while preserving the database identifiers and columns named `__proto__`. Custom types named
  `constructor`, `__proto__` or `toString` keep their schema-qualified codecs instead of selecting inherited object
  properties. Accept both supported Temporal constructor families.
  The Drizzle adapter now uses update factories for inserts only when no database or application default exists.

  PostgreSQL state saves explicitly select READ COMMITTED isolation through the generic database adapter. Competing
  versioned saves return one successful replacement and one conflict even when the pool defaults to stronger isolation.
- [438cddd](https://github.com/okikio/utils/commit/438cdddc555251fd44f1e03e2bdc5016bb92dac3) Keep the minimum delay between recovery scans, including after a failed scan or an immediate request for more work.
- [b4d0239](https://github.com/okikio/utils/commit/b4d02394da6696e1bfa60c2db854a006547f3f4f) Keep valid quantities when an attribute is missing or invalid. Group excess values without overwriting the raw observation. Convert stored integers to exact report values with meter.observation().
- [f3cff20](https://github.com/okikio/utils/commit/f3cff209d212e332a2de4709af4a81676f28474f) `placement.session()` accepts `borrows`, the session policy's `maximumBorrows`, with the reference's `id`. The
  saved placement then carries `session: { id, borrows }`, and the PostgreSQL workflow store treats the session's
  borrows as capacity: it claims at most `borrows` jobs of one session at one time and passes over the rest until one
  settles, instead of letting the owner refuse them as `busy`. The borrows are `borrow` unit rows of the owner
  `session:<id>` in the `capacity` table, made when a job is saved, so no new migration is needed. A claim never waits
  for a borrow, and the candidate scan leaves out the jobs of a session whose borrows are all held. A placement with a
  `session` requires an exact executor (`on`), and nested placements with different sessions are rejected.
  `@okikio/sql/postgres` adds `fn.concat()`.
- [adaef48](https://github.com/okikio/utils/commit/adaef481cba7c378045c42c4cdf03cb8aab7cb84) `service.openapi()` now writes an operation's requirements under the `x-okikio-requirements` extension key. The old
  key named another project. Read the new key in tools that consume the generated document:

  ```ts
  const document = await service.openapi(compiled, { title: 'Widgets', version: '1.0.0' });
  const requirements = document.paths['/widgets/{widgetId}']?.get?.['x-okikio-requirements'];
  ```
- [b02b602](https://github.com/okikio/utils/commit/b02b60240edb12c50092c19899e67f523b5d98db) The PostgreSQL workflow schema moves to revision 4, which adds the tables of fair scheduling: `nodes` (one row per
  node of the scope tree, under each priority band), `scopes` (the policy of one scope path in every band),
  `constraints` (shared limits that are not tenants), `runs.priority`, and each job's leaf, lane, class, demand, cost
  and constraint keys. Drain workers and call `migrate()` to upgrade. The upgrade turns a stored
  scope that breaks the scope path rules, such as `a//b`, into one percent-encoded segment (`a%2F%2Fb`). It stops with
  `scope_invalid` or `scope_conflict`, and changes nothing, when a scope has no valid form or its escaped form is already
  in use by a run with the same key. Claims do not use the new tables yet.
- [8a78e55](https://github.com/okikio/utils/commit/8a78e553a5a8c0748842440711bef092532a4f9d) `@okikio/sql` splits into a dialect-neutral core and one entry point per SQL dialect. `@okikio/sql` keeps expressions, conditions, tables, scope checks and the executor port; `@okikio/sql/postgres` adds PostgreSQL statements, types, the `fn` catalog, `json`, DDL and triggers; and the Postgres.js binding moves to `@okikio/sql/postgres/postgresjs`. Every type, table and expression knows its dialect, and mixing two dialects throws. Statements now enforce tabular scope: an expression's type names the tables, aliases and named rows it reads, and a statement that reads a source it does not define fails to type-check and throws when built. Correlated subqueries pass their outer columns up; named subqueries, unions, constraints and triggers must stay within their own sources. `collate` and `later` are functions of the PostgreSQL entry point, and a NULL value is written `cast(null as type)`.
- [0396bfb](https://github.com/okikio/utils/commit/0396bfbba751b9fd8d586737e093c9cd5cf8569d) Use `@okikio/http/client` to call an upstream without a service definition. The client preserves the caller's
  cancellation reason, bounds JSON response reads, and keeps a request deadline active through streaming when selected.
- [c3f6367](https://github.com/okikio/utils/commit/c3f6367594483c79bef417022012845c1595a622) Add `@okikio/scheduler/fair`, an in-memory hierarchical fair scheduler. Work is grouped by a `/` scope such as
  `acme/sales`, and every prefix is a tenant that gets a share by weight among its siblings with work waiting. It has
  priority bands 1 to 5 (weighted 64:16:4:2:1, or strict with promotion), a `topBand` per scope, `maxActive`, GCRA rates,
  floor and ceiling shares, limits that descendants inherit, shared constraint keys, dominant-share costs with a settle
  correction, continue-first work, lanes, an age sweep, and `explain()`, which names what holds an item back.
  `parseScope()` is the one parser of scope paths.
- [5908ef7](https://github.com/okikio/utils/commit/5908ef7a0a61de94b9b5366ae679df0c0c425a85) Use `@okikio/capability/effect/meter/standard` for the standard usage meters: CPU, memory peak, storage, network, wall
  time and queue wait. `standard.usage()` records one reading per available counter of a `@okikio/runtime/usage` delta.
- [3f45ba0](https://github.com/okikio/utils/commit/3f45ba0863b93a07363cc0e0747b1371cd3de444) The PostgreSQL workflow store keeps a compute node's `capacity` as unit rows in a new `capacity` table (schema revision
  5). A claim locks free units with `FOR UPDATE SKIP LOCKED`, so hosts under one shared node claim at the same time
  instead of waiting for one capacity check, and the per-claim count of running jobs is gone. A unit is free again as soon
  as its job is no longer claimed, so no other operation writes to it. Registration refuses a compute capacity above
  65,536 units. Drain workers and call `migrate()` to upgrade; workers fill the units when they register again.
- Updated dependencies: @okikio/activity (npm)@0.0.1-beta, @okikio/authz (npm)@0.0.1-beta, @okikio/capability (npm)@0.0.1-beta, @okikio/collection (npm)@0.0.1-beta, @okikio/context (npm)@0.0.1-beta, @okikio/dispose (npm)@0.0.1-beta, @okikio/duration (npm)@0.0.1-beta, @okikio/env (npm)@0.0.1-beta, @okikio/format (npm)@0.0.1-beta, @okikio/hash (npm)@0.0.1-beta, @okikio/hono (npm)@0.0.1-beta, @okikio/http (npm)@0.0.1-beta, @okikio/input (npm)@0.0.1-beta, @okikio/pool (npm)@0.0.1-beta, @okikio/query (npm)@0.0.1-beta, @okikio/result (npm)@0.0.1-beta, @okikio/runtime (npm)@0.0.1-beta, @okikio/scheduler (npm)@0.0.1-beta, @okikio/schema (npm)@0.0.1-beta, @okikio/server (npm)@0.0.1-beta, @okikio/sql (npm)@0.0.1-beta, @okikio/storage (npm)@0.0.1-beta, @okikio/streams (npm)@0.0.1-beta, @okikio/task (npm)@0.0.1-beta, @okikio/telemetry (npm)@0.0.1-beta, @okikio/worker (npm)@0.0.1-beta, @okikio/workflow (npm)@0.0.1-beta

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
- [9db605a](https://github.com/okikio/utils/commit/9db605ab14a6b042425c2759da37e4a4ef79aca1) Move entitlement checks to authz/entitlement, usage recording to capability/effect/meter, and codecs to schema/codec.
  Retire the three standalone packages and their old umbrella paths. Entitlement checks retain trusted definitions,
  ordered policy batches, denial errors, and limits from the import scenario.

  Use env.define() and resource.document() instead of their redundant aliases. Share cancellation observation and snapshot
  validation across worker transports. See docs/maintenance/04-consolidation.md for migration steps and ownership limits.

### Patch changes

- Updated dependencies: @okikio/activity@1.0.0, @okikio/authz@0.1.0, @okikio/capability@1.0.0, @okikio/collection@1.0.0, @okikio/context@1.0.0, @okikio/dispose@0.1.0, @okikio/duration@0.1.0, @okikio/env@1.0.0, @okikio/format@1.0.0, @okikio/hash@0.1.0, @okikio/hono@0.1.0, @okikio/http@1.0.0, @okikio/input@1.0.0, @okikio/pool@0.1.0, @okikio/query@1.0.0, @okikio/result@1.0.0, @okikio/runtime@1.0.0, @okikio/scheduler@1.0.0, @okikio/schema@1.0.0, @okikio/server@1.0.0, @okikio/storage@1.0.0, @okikio/streams@0.1.0, @okikio/task@0.1.0, @okikio/telemetry@0.1.0, @okikio/worker@1.0.0, @okikio/workflow@1.0.0
