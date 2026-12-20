# Consolidate capability ownership

Entitlement checks moved to Authz, effect meters moved to Capability, and codecs moved to Schema. Update the
import paths in your code and the dependency names in your manifests. The old packages no longer provide
compatibility imports.

| Former import         | Current import                    | Dependency           |
| --------------------- | --------------------------------- | -------------------- |
| `@okikio/entitlement` | `@okikio/authz/entitlement`       | `@okikio/authz`      |
| `@okikio/meter`       | `@okikio/capability/effect/meter` | `@okikio/capability` |
| `@okikio/codec`       | `@okikio/schema/codec`            | `@okikio/schema`     |

The matching `@okikio/utils/authz/entitlement`, `@okikio/utils/capability/effect/meter`, and
`@okikio/utils/schema/codec` paths forward those same implementations. Their `types` subpaths move with them. Existing
meter IDs and effect IDs retain their meaning. Codec decode and encode types stay independent.

Entitlements remain different from member permissions. A private application's richer entitlement contracts informed the trusted
definitions, requirement catalogs, checker batching, denial errors, and limits now available here. This repository
contains the generic mechanism. Application plan policy and persistence remain outside it. The private applications have not been migrated by
this change.

Use `env.define()` to create environment definitions. The redundant `env.ambientironment()` spelling is removed, including
from the Zod and Valibot adapters. Use `resource.document()`; its `manifest` alias is removed. Environment manifests
remain `env.manifest()` because that operation projects deployment metadata and is not the removed resource alias.
Catalog facades remain where they preserve definition types, literal IDs, selected keys, or useful domain vocabulary.

## Retire old standalone npm names

Some old npm names still have a `0.0.0` release. Deprecate that version with its replacement import
so npm can warn people who install it. Keep the archive available for existing lockfiles. The npm
account that maintains the package must authorize the deprecation.

| Former npm name | Current import |
| --- | --- |
| `@okikio/capacity` | `@okikio/scheduler/capacity` |
| `@okikio/catalog` | `@okikio/collection/catalog` |
| `@okikio/codec` | `@okikio/schema/codec` |
| `@okikio/concurrency` | `@okikio/scheduler/concurrency` |
| `@okikio/css` | `@okikio/format/css` |
| `@okikio/csv` | `@okikio/format/csv` |
| `@okikio/deno` | `@okikio/runtime/deno` |
| `@okikio/effect` | `@okikio/capability/effect` |
| `@okikio/entitlement` | `@okikio/authz/entitlement` |
| `@okikio/fault` | `@okikio/result/fault` |
| `@okikio/meter` | `@okikio/capability/effect/meter` |
| `@okikio/permission` | `@okikio/authz/permission` |
| `@okikio/process` | `@okikio/worker/process` |
| `@okikio/queue` | `@okikio/scheduler/queue` or `@okikio/storage/queue` for persistent queues |
| `@okikio/record` | `@okikio/collection/record` |
| `@okikio/requirement` | `@okikio/capability/requirement` |
| `@okikio/resilience` | `@okikio/capability/resilience` |
| `@okikio/resource` | `@okikio/capability/resource` |
| `@okikio/robots` | `@okikio/format/robots` |
| `@okikio/sitemap` | `@okikio/format/sitemap` |

The former `@okikio/email`, `@okikio/html`, and `@okikio/version` packages have no direct
replacement export in the current workspace. Use a retirement notice without an import suggestion
for those three. The failure API moved to `@okikio/result/failure`. The former `@okikio/failure`
has no public npm listing to deprecate.

## Keep observation separate from control

Context now owns `isSnapshot()` and `observe(signal, promise)`. Process channels and Worker transports use those
contracts. `observe()` stops waiting when cancelled and rejects with the exact signal reason. It removes its listener
and consumes late rejection. It does not stop the underlying validator or wait for that validator's cleanup. `waitFor()`
remains a different operation for registered callbacks and cooperative checkpoints.

Effect and Failure use `record.is()` to inspect inert envelopes, then validate their different required fields. HTTP
forwarding and response-header configuration use one dense string-list snapshot. That operation permits prefixes; it is
not header-name validation. Environment adapters share normalization and secret-example rules, while each adapter
retains its schema metadata reader and its own identity cache.

## Retain Task for the behavior it supplies

Task controls one local operation: cooperative pause/resume, cancellation, joined cleanup, and progress observation.
Workflow now imports its standard `ProgressEffect`. The executable Task examples and tests demonstrate pause and resume
at checkpoints. Removing it would remove that behavior, rather than just a package boundary. Durable workflows do not
need a second Task scheduler. Their saved jobs and retry policy remain authoritative.

The older review found little direct Task usage in application copies. That does not justify deleting a now-used
standalone capability or modifying application repositories during this consolidation. A later application migration can
remove unused copies after tracing its actual imports.

## Migrate deliberately

Run the portable tests and Deno tests for the moved capabilities. Run package/export checks and README examples. Worker
and process-channel tests protect cancellation and transport behavior. Basic schema imports must not pull in codecs;
static entitlement declarations must not pull in checker execution. These are import-graph checks, not claims of
measured bundle-size or startup improvements.

No billing accounting behavior, external entitlement wiring, or copied application deployment is proven merely by moving
these modules. Verify those flows when migrating their owners.

## Use operation names that describe the work

Use these names when writing or updating consumers. Existing imports and objects still expose
the earlier names as deprecated aliases.

| Where | Earlier name | Operation |
| --- | --- | --- |
| `@okikio/activity` | `call`, `runLocal` | `invoke(implementation, input)` validates the input, runs one attempt in this process, and returns its checked result. |
| `@okikio/capability/requirement` | `apply`, `enforce` | `check(ctx, requirements)` waits for policy checks. A denial rejects before you start the protected work. |
| `@okikio/capability/requirement` | `bind`, `attachViews` | `attach(ctx, requirements)` makes requirement-specific views available in the context. |
| `@okikio/server/client` | `client.call`, `client.send` | `client.invoke(operation, input)` sends a declared HTTP operation and decodes the response. |
| `@okikio/worker/thread` and `@okikio/worker/process/channel` | `control.call` | `control.request(request)` sends the parent a correlated request while the original job is active. |
| The worker and process open options | `call` | `respond(request)` answers a request from the child. It takes precedence when both options are present. |

For example, if your local Activity turns text into uppercase, `await activity.invoke(upper, 'hello')`
returns `'HELLO'`. If a worker needs permission to read an image, it can use
`await control.request({ permission: 'media.read' })` with a protocol that accepts that request.
The parent's `respond` can reply with `{ allowed: true }`. The worker still owns finishing the
original job. Existing workers use the same `call` protocol frames and schema keys.

`requirement.check` is the call that can stop the enclosing operation. Resource borrowing calls it before resolving an
already cached resource. The Activity runner calls it before the first attempt unless the owning host already admitted
the attempt. The workflow runner calls it before scheduling activity work, so a denied request uses no provider capacity.
`requirement.attach` prepares views for those calls. A later permission check can still need a concrete target supplied
by application code.
