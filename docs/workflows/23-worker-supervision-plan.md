# Start work without starting a process for every job

A batch of 10,000 short imports needs parallelism. Start a small set of warm workers, send requests to them, and replace a failed worker within a restart budget. Choose a subprocess when a job needs a native executable or a separate OS failure boundary. An actor's mailbox and committed reply live in the actor store while either host exits.

## Reuse the existing owners

Worker Thread correlates a request and reply. Worker Process owns subprocess streams, signalling and joined cleanup. Runtime supplies native factories. Pool can lend a warm host and Scheduler can bound the queue. The existing Supervisor owns one native generation, refuses admission while it is unavailable or full, and never replays a dispatched request. Compose several through Pool for warm capacity. The supervisor status is observable; its joined termination receipt is the authority for replacing a host.

BEAM shows the value of observing exits and setting a maximum restart intensity. Use its restart-intensity window to evaluate the current lifetime-count policy: a flapping worker and several widely spaced failures have different operational impact. Threads and subprocesses have their own startup costs, memory and isolation. A logical actor ID should survive the replacement of either. [OTP supervisors](https://www.erlang.org/doc/system/sup_princ.html) · [Node worker threads](https://nodejs.org/api/worker_threads.html) · [Bun subprocesses](https://bun.com/docs/runtime/child-process)

The [Gleam prototype's worker tree](https://github.com/Kaiju-Ind/bunny-beam/blob/b585241a23418ba50a23670d72d3a92840917837/src/bo_workers.gleam)
uses a factory for temporary actors, a registry, and scanners under one supervisor. Its
[ordered-alarm fixture](https://github.com/Kaiju-Ind/bunny-beam/blob/b585241a23418ba50a23670d72d3a92840917837/test/ordered_alarms.gleam)
moves time in the database fixture and tests the production admission and settlement paths. In JavaScript, keep a
durable mailbox per logical address and run turns on a bounded set of warm hosts. Let a database transaction choose
the next mailbox entry even when several host generations are alive.

For a crawl frontier, queue a URL, wake one worker, and add discovered work during the turn. Return the committed
receipt before telling a caller that the URL is complete. If a worker disappears after commit, use the ticket for that
same URL to recover the outcome. If the supervisor reports uncertain completion, reconcile the ticket before retrying.
Worker process or thread lifetime remains independent from the logical frontier.

## Composing a warm fleet

1. An application declares the worker module, transferred payload policy, and runtime factory. The supervisor opens a bounded number of warm hosts and waits for each ready handshake.
2. A scoped request leases a host. A caller can stop waiting while work cleans up. Keep the lease charged until release is acknowledged or host termination is confirmed.
3. Unexpected exit retires that host and settles its pending transport requests. A restart uses the same logical slot with a new generation and consumes the restart budget. The application or durable store decides whether unfinished work can run again.
4. The current supervisor shares a lifetime restart budget between startup failures and replacements. When the budget is exhausted, report the failure to the parent and stop admitting work for that slot.
5. Owner shutdown stops admission, drains or cancels active work and joins each child termination. Concurrent shutdown callers share the close receipt.

Use independent restart as the first deployment topology. Restart groups require a concrete dependency that becomes invalid after a sibling exits. Supervisor restart has no authority to commit actor state. The actor worker still needs a valid store claim.

## Measure the first useful reply

Compare direct execution, cold thread, warm thread, cold process and warm process for one workload and response contract. Measure readiness, first reply, sustained throughput, p50/p95 queue wait and reply time, startup and peak resident memory, cancellation-to-exit and unreleased capacity. Test 0-byte, 4 KiB and 64 KiB payloads, then repeat under contention. Prove unique replies and zero leaked hosts before using the timing results.

Measure on the pinned Node, Deno and Bun versions. Browser threads and containers get separate runs. Use existing runtime permission and signal ownership. Keep browser code free of subprocess imports. [Bun workers](https://bun.com/docs/runtime/workers) · [Deno permissions](https://docs.deno.com/runtime/reference/cli/run/)

## Rust and JavaScript consumers

TypeScript and JavaScript callers use the same checked payload and response contract. Add a Rust reader and a pure transition fixture against the shared portable records first. Test exact number representation, missing versus JSON null, receipt identity and error paths. Run through the validated subprocess transport before evaluating a native binding or WASI for an actual CPU hot path. Include conversion and boundary overhead in that comparison. The existing Rust contract and effect crates own stored compatibility.

## Teach the caller what happens

Begin each guide with one concrete problem. Show the first use and expected result. Introduce a failed worker, then follow the caller's ticket through recovery. Only then explain leases, restart budgets and ownership. Effect's scope guide uses a resource and an observable release before discussing the lifetime abstraction. Apply the same ordering to public TSDoc and private invariant comments. [Effect resource scopes](https://effect.website/docs/v4/resource-management/scope)
