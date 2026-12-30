# What stays alive when a page finishes?

A page can finish while its progress display and a shared download are still live.
Close the page owner. Drop views and detached methods when the display leaves.
A weak key allows collection once the key becomes unreachable. It cannot close a
connection, remove a timer or cancel work. No correctness decision depends on a
collection running.

## Follow a page through Context

| Source in packages/context | What keeps data alive and what ends it |
| --- | --- |
| `mod.ts` and `types.ts` | Entry points and type contracts. Follow an operation to its defining module. There is no second runtime for the aliases. |
| `core.ts` | `create` owns one controller and cleanup stack. `with` shares this owner via `lifetimes`. A live view therefore retains its owner. `clone`, `timeout` and `deadline` own separate cleanup. Abort stops work. Disposal also joins it where registered. |
| `fields.ts` | `operations` maps a marker or attached function to the original callback. Keeping an attached function keeps its view. `views` and `forwarded` are weak membership checks. `getterOwners` keeps an original instance while its getter survives. A getter caches returned functions weakly. Ordinary aliases share a temporary map for one copy. |
| `signal.ts` and `snapshot.ts` | `combineSignals` borrows signals. `linkSignal` returns removal to the child. `observe` leaves two small reactions on the borrowed promise until settlement, clearing their references to the cancelled request. Repeated waits on a never-settling promise can still grow. `restore` creates fresh ownership from inert fields. |
| `time.ts`, `delay.ts` and `clock.ts` | Validate duration and timer bounds before scheduling. Sleeping keeps one pending entry until wake or abort. TestClock scans pending timers in place. `next` scans once and `pending` sorts only on inspection. |
| `waiting.ts` and `testing.ts` | A completed callback wait clears its cleanup, signal, failure and promise. Keeping a stale resume function leaves only an inactive wait. `settles` cancels its timer and leaves the producer running. Simulations bound steps and microtask turns, since an idle clock cannot prove I/O finished. |
| `events.ts` | Each subscriber owns one listener. Abort, unsubscribe or a one-shot event releases it. A structural target can call back during registration, so the adapter waits for registration to unwind before final removal. |
| `state/cell.ts` | One current value, one pending aggregate and the last observer error can survive. Shared getter descriptors preserve enumerable fields without allocating per-instance getters. A detached writer callback keeps its writer. Closing the writer releases its equality and error callbacks. An unsubscribed handle releases its signal. |
| `state/map.ts` | `map` reads one source without an intermediate values array. `combine` reads all inputs per notification. Disposal disconnects upstream and clears the calculation and error hook. The last result, an error or a user callback may itself refer to the input. |
| `state/values.ts` | The returned Observable borrows the reader for future subscribers. Each subscription listens to `reader.changes` until completion or unsubscribe. Drop the Observable too when the last value is no longer needed. |
| `state/mod.ts`, `state/store.ts` and `state/snapshots.ts` | The entry point exposes local and stored owners. The envelope names a contract and version. Encoding, byte bounds, copying and decoding happen before publication so a decoder cannot mutate the candidate being saved. |
| `state/persistent.ts` | An isolated write skips queue registration. Cancelled waiting calls release their slot. A started save must report its outcome. `maximumPending` bounds admitted operations and `maximumBytes` bounds each encoded value. Neither limits arbitrary objects captured by application closures. |

The [Node probe](../benchmarks/10-context.md#hold-the-consumer-and-release-the-producer)
measures selected paths. A closed reader can still hold a large last value. Publish a count
or cursor instead of the page body when that is all the display needs.

## Other weak collections in Utils

The source review found 44 weak maps, 20 weak sets and one finalization registry in
package implementations. The groups below describe reachability. The Context probe above covers only the cases it constructs.

| Package | Review the strong owner when memory grows |
| --- | --- |
| authz, capability, collection, env, result | Definitions, attribute metadata, brands and catalog lookups live as long as their definitions or values. Traversal guards are local. A permanent application catalog keeps its entries alive. |
| schema, query | Compiled readers, shape metadata and selection caches follow schema or input identity. Per-read recursion guards end with their traversal. Reusing definitions avoids compiling replacements. |
| http, server | Request memo entries and body reads can include entire payloads. Release the request and finish or cancel the body. Response cleanup promises follow responses. Route indexes and resource plans live with the service. Per-request middleware membership follows the request. |
| scheduler, input, telemetry | Admission and fair-pool state, active device feedback and open stage stacks can be reached through waiting work. Release capacity, stop feedback and end stages explicitly. |
| workflow, saved values | [Durable snapshots](../../packages/workflow/durable.ts) mark the root of each completed copy in a weak set. Holding the original page does not retain the copy. A parked generator can still hold that copy until it resumes or closes. |
| storage, workflow | Claim snapshots and checkpoint plans follow the original claim. A retained claim can keep a run snapshot. Transactions are marked inactive on exit. Do not keep transaction handles or executor wrappers. Session receipts and operation identity are bookkeeping. The database owns recovery. |
| hash | The WebAssembly finalizer holds a numeric slot. Dispose hash state explicitly to return that slot promptly. Finalizer scheduling is host-dependent. |

Test fixtures also associate logs, ports and worker state with child processes and
HTTP scopes with requests. Stop the children and release fixture handles after each run.
The freeze benchmark uses a traversal guard. The memory probe uses weak references only
to sample lifetimes.
