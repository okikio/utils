# Consumer scenarios

Use this index when you want to know what a test actually proves. Each entry names the original application task,
the failures the Utils tests exercise, and what the application still has to supply. To write and run an example
instead, start with the [composition guide](./03-composition.md).

| What you want evidence for | Start here |
| --- | --- |
| Keep a contact file's original cells | [CRM import](#crm-import) |
| Discover URLs or run a child process | [Sitemap discovery](#sitemap-discovery) or [process pools](#process-pools) |
| Check that a replacement worker can finish saved work | [Workflow recovery](#workflow-recovery) |
| Verify a signed request before using its contents | [Signed callback](#signed-callback) |

The [testing guide](./maintenance/01-testing.md) explains how to run source tests, emitted package consumers, and
container recovery. The [27-package capability map](./maintenance/06-capabilities.md) adds advanced scenarios, boundary
tests and the limits of each check. Read the executable suites for the actual assertions.

## crm-import

Stage CRM file streams, preserve original columns/row occurrences, then hand cells to application validation.

Failure cases: Late explicit headers, malformed rows, byte/row/cell bounds, and chunk splits cannot silently alter
original cells.

Ownership: CSV releases the reader when reading ends or the caller closes the document. The application keeps the
rows in memory so the user can edit the draft.

Proof level: Reconstructed generic import composition and exact generated-cell oracles; no browser UI or IndexedDB
recovery claim.

Executable evidence:

- [tests/discovery.test.ts](../tests/discovery.test.ts)
- [packages/format/csv/properties.test.ts](../packages/format/csv/properties.test.ts)

## sitemap-discovery

Parse Sitemap records and collect page URLs before the application admits bounded crawl work.

Failure cases: Namespaces, malformed/hostile documents, producer cancellation, and exhausted capacity must retain their
distinct outcomes.

Ownership: The parser reads the sitemap source. The application collector chooses how to fetch pages, whether to
use a browser, and how many pages it can start processing at once.

Proof level: The tests use public imports to parse sitemap inputs and check the work limits. They do not crawl
remote sites.

Executable evidence:

- [tests/discovery.test.ts](../tests/discovery.test.ts)
- [packages/format/sitemap/mod.test.ts](../packages/format/sitemap/mod.test.ts)
- [packages/scheduler/concurrency/bounded.test.ts](../packages/scheduler/concurrency/bounded.test.ts)
- [packages/scheduler/capacity/mod.test.ts](../packages/scheduler/capacity/mod.test.ts)

## process-pools

Bound waiting archive/browser work, exchange framed requests, and replace invalid native providers before retry.

Failure cases: Native process loss, output/frame limits, cancelled waiting work, and stale completion cannot leak
ownership or corrupt the result.

Ownership: Applications select adapters/launch arguments; generic process and pool capabilities own child/lease
disposal.

Proof level: Real Deno child replacement and native Node child/group tests plus deterministic coordination; no WACZ or
Chrome implementation claim.

Executable evidence:

- [tests/coordination.test.ts](../tests/coordination.test.ts)
- [tests/worker/orchestration.test.ts](../tests/worker/orchestration.test.ts)
- [packages/worker/process/mod.test.ts](../packages/worker/process/mod.test.ts)
- [packages/worker/process/node.test.ts](../packages/worker/process/node.test.ts)
- [packages/worker/process/channel/mod.test.ts](../packages/worker/process/channel/mod.test.ts)

## media-jobs

Run a downloadable or conversion job under one Task/context and acquire storage only when required.

Failure cases: Cancellation releases cooperative pauses; late acquisition closes; primary and cleanup failures both
remain observable.

Ownership: Task owns local execution cleanup; resource owns an acquired filesystem; progress/logging remain
observational application concerns.

Proof level: Generic lifetime/cleanup contracts exercised through the public API. Media codecs, remote resume, and
browser OPFS remain the consumer repos test.

Executable evidence:

- [packages/task/mod.test.ts](../packages/task/mod.test.ts)
- [packages/context/mod.test.ts](../packages/context/mod.test.ts)
- [packages/capability/resource/mod.test.ts](../packages/capability/resource/mod.test.ts)
- [packages/dispose/mod.test.ts](../packages/dispose/mod.test.ts)

## platform-services

Compile exact service definitions, validate request input, mount service routes, and reconstruct upstream trust
metadata.

Failure cases: Missing authority/handler coverage, failed readiness, malformed framing, untrusted headers, and
total-body timeout fail safely.

Ownership: Definitions import without acquisition; runtime owns request resources; host owns listeners, routing origins,
and logging configuration.

Proof level: Generic Fetch/Hono/gateway compositions and schema/query contracts; no PostgreSQL, deployed gateway, or
application identity integration claim.

Executable evidence:

- [tests/hosts/mod.test.ts](../tests/hosts/mod.test.ts)
- [packages/server/service/compile.test.ts](../packages/server/service/compile.test.ts)
- [packages/server/service/runtime.test.ts](../packages/server/service/runtime.test.ts)
- [packages/server/gateway/mod.test.ts](../packages/server/gateway/mod.test.ts)
- [packages/hono/mod.test.ts](../packages/hono/mod.test.ts)

## signed-callback

Retain exact callback bytes, authenticate before JSON parsing, and lazily acquire optional signing material.

Failure cases: Invalid signatures, oversized bodies, cancelled reads, and missing provider configuration cannot invoke a
trusted handler.

Ownership: Request runtime owns the body; application supplies signing configuration and durable acceptance policy.

Proof level: Published webhook vector and generic raw-byte service scenario; no production callback delivery or database
commit claim.

Executable evidence:

- [packages/http/webhook/mod.test.ts](../packages/http/webhook/mod.test.ts)
- [packages/server/service/runtime.test.ts](../packages/server/service/runtime.test.ts)
- [tests/provider.test.ts](../tests/provider.test.ts)

## provider-lazy

Describe capabilities and OpenAPI without opening optional providers; acquire only on a requiring operation.

Failure cases: Failed acquisition preserves unrelated routes and can be retried; stale values close if disposal wins.

Ownership: Definition creation borrows metadata only; acquired values transfer disposal to the collection.

Proof level: Independent provider double tests acquisition isolation; physical OPFS providers are tested by their
own library.

Executable evidence:

- [tests/provider.test.ts](../tests/provider.test.ts)
- [packages/capability/resource/mod.test.ts](../packages/capability/resource/mod.test.ts)
- [tests/imports.test.ts](../tests/imports.test.ts)

## workflow-recovery

A customer submits a file and loses the reply. A worker saves the first 1,000 accounts, then stops before it
reports success. Can a replacement finish the last five without writing the first batch again?

With Docker running, start in the repository root. The test starts a disposable PostgreSQL container by default.
Leave `UTILS_WORKFLOW_TEST_DATABASE_URL` unset unless you own a disposable test database.

```sh
mise run prepare
mise exec -- node --test --test-name-pattern='SIGKILL at import.batch.committed' tests/workflows/recovery.test.ts
```

Look for the import ID, 1,005 accounts and two batch receipts. The [recovery test](../tests/workflows/recovery.test.ts)
retries the original submission with the same key and checks that the ID stays the same. It edits a source row
after the crash. The [replacement worker](../tests/workflows/scenarios/host.ts) polls PostgreSQL with notifications
off. If it writes the first batch again, the edit changes the first account and the test fails even if the row
count still looks right. The [import activity](../tests/workflows/scenarios/import.ts) reads the receipt before
it writes. The account changes and receipt commit in the same transaction.

If the test times out, check database access and the replacement worker's startup output first. To compare a
crash before the batch was saved, run the same command with `SIGKILL at import.source.committed`. In that case
the correction must reach the first account.

This checks process loss with a surviving database. A database restore needs a separate exercise. An external
service also needs its own durable record of accepted writes. These in-memory tests cover local scheduling,
worker replacement and replay separately.

- [tests/worker/restart.test.ts](../tests/worker/restart.test.ts)
- [tests/worker/orchestration.test.ts](../tests/worker/orchestration.test.ts)
- [tests/workflow.test.ts](../tests/workflow.test.ts)
- [packages/workflow/scheduler.test.ts](../packages/workflow/scheduler.test.ts)
- [packages/workflow/dispatch.test.ts](../packages/workflow/dispatch.test.ts)

## core-authority

Declare target-aware identity/billing requirements and project accepted measurements through explicit owner
capabilities.

Failure cases: Absent/malformed checker authority fails closed; duplicate definitions cannot silently merge unrelated
requirements.

Ownership: Applications own provider authorization and billing interpretation. Generic definitions remain import-safe
and meters announce facts only.

Proof level: Definition/batch/measurement composition tested with independent authority doubles; no live billing or
identity-provider policy claim.

Executable evidence:

- [packages/authz/permission/mod.test.ts](../packages/authz/permission/mod.test.ts)
- [packages/capability/requirement/mod.test.ts](../packages/capability/requirement/mod.test.ts)
- [packages/authz/entitlement/mod.test.ts](../packages/authz/entitlement/mod.test.ts)
- [packages/capability/effect/meter/mod.test.ts](../packages/capability/effect/meter/mod.test.ts)

## repository-failures

Carry declared failures and bounded diagnostics across schema, provider, and observation boundaries.

Failure cases: Unsafe accessors, unknown identities, invalid nested data, reporter errors, and circular diagnostics
remain bounded without executing caller code.

Ownership: The process keeps the original error. Other processes receive a copy prepared for transport. A report
does not decide whether the operation succeeded or failed.

Proof level: Focused public contracts and generic lifecycle projections are strongest current evidence; no historical
deployment dependency is invented.

Executable evidence:

- [packages/failure/mod.test.ts](../packages/result/failure/mod.test.ts)
- [packages/fault/mod.test.ts](../packages/result/fault/mod.test.ts)
- [packages/schema/codec/mod.test.ts](../packages/schema/codec/mod.test.ts)
- [packages/telemetry/lifecycle.test.ts](../packages/telemetry/lifecycle.test.ts)
