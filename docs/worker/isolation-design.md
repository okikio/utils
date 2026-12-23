# Choose where a worker program runs

A media import can parse a manifest in a thread, convert a file in a separate process, and send OCR work to a
machine with a GPU. All three steps should feel like ordinary typed operations to the developer. If a machine
disappears, the person waiting for the import should still be able to find its progress and recover the saved
result.

**Recommendation.** Give an operation one typed program description and let the host explicitly choose a
thread or process for it. In a workflow, make that choice in the activity worker's setup. Workflows keep their
saved steps and retries. Durable Actors keep their work queue, state, and replies. A remote worker claims
saved work through the existing queue. This proposal adds a convenient way to start and reuse programs on a
host. It leaves the isolation API at the design stage.

[Try the proposed call sites](#the-call-sites) · [Follow a workflow](#media-import-with-a-crashed-converter) ·
[See a process that owns threads](#a-process-that-owns-threads) ·
[Connect Actors and Workflows](../workflows/actors-and-workflows.md) ·
[Plan capacity](#high-throughput-imports) · [Test the design](#what-we-would-prove-first)

## The call sites

### Run one operation on this host

These examples are API sketches. Start from a normal ES module compiled and shipped with the application. A
program description identifies the module, operation ID, and request and reply formats. The application
chooses the runtime adapter, limits, and executable. A named export lets one module provide several operations
without transferring a live function. The host resolves that export from the deployed module and checks the
operation before running it.

```ts
const ExtractPage = worker.program({
  id: "media.extract-page",
  version: 1,
  entry: {
    module: new URL("./extract-page.worker.js", import.meta.url),
    export: "extractPage",
  },
  request: PageRequest,
  reply: PageArtifact,
});

await using extractor = await worker.open(service, ExtractPage, {
  runIn: "thread",
  adapter: nodeThread,
});

const page = await extractor.request(request, { source: inputRef, page: 7 });
```

For a subprocess, change host setup to use `runIn: 'process'`, an explicit process adapter, and a trusted
executable or runtime. Keep the same program description and request when both can run the module. A native
executable with a different interface can have its own typed program description and a small bridge. The first
version should use the existing framed process channel for typed messages. A command that only reads input and
returns output can continue using the existing process API directly.

Use `open` to acquire one reusable program session. It resolves after the program has loaded and agreed on the
operation and message format. If the child starts but fails to load or negotiate, join its cleanup before
returning the error. Preserve the distinction between a native exit and cleanup that could not be confirmed. A
later convenience like `run` can open a session, make one request, and close it. It would fit one-off tools.
Traffic-heavy applications should open sessions at service startup or borrow one from a pool.

The service context owns the session and its shutdown. The request context owns the deadline and cancellation
for one request. If a caller stops waiting, the request may still be using a slot or could already have made a
change. Release capacity when the program confirms completion or cancellation, or when its host has been
stopped. Report uncertainty when the host disappears after accepting the request and before returning a reply.

### Run a saved activity through a pool

The workflow asks for a named activity. The application hosting the activity decides whether to use the thread
or process provider, how many children to keep warm, and which version of the program to serve. The sketch
below separates workflow code from host setup.

```ts
// Sketch of workflow code. Workflow history records the saved activity step.
const text = yield * runActivity(ExtractPageActivity, {
  source: inputRef,
  page: 7,
});

// Sketch of host setup. The application starts this pool once per host.
serveActivities({
  activities: [ExtractPageActivity],
  programs: [ExtractPage],
  runIn: "process",
  pool: { workers: 8, maxWaiting: 0 },
});
```

Here the saved activity queue already holds waiting work. Setting `maxWaiting: 0` in the sketch makes a full
local pool refuse another request rather than quietly growing a second queue in memory. The actual provider
and scheduler need to agree on how to advertise free capacity, take work and return a claimed job when no slot
remains. Prefer reserving local capacity before claiming when the existing scheduler can support it. Where the
order cannot be changed, prove that a rejected start returns the claim promptly and does not count as an
application failure. The pool owns opened children. The scheduler owns waiting jobs. The activity worker owns
each attempt until it records the outcome for the current claim.

### Give remote work a saved address

Expose a saved-work call separately from an open local session. A call that can survive loss of either machine
needs an accepted work ID and a way to read its saved outcome. Existing Workflow and Actor entry points
already provide ways to express that difference. Avoid a `runIn: 'remote'` option on `open` that would make an
RPC look like a durable enqueue. A future thin client can offer a small `submit` and `status` surface once it
identifies the actual queue and store.

A region outage changes which host can run an attempt. It does not give a different store permission to accept
writes for the same actor. That is a separate operation with a testable database handoff.

## What Utils already supplies

The table distinguishes the tools available on main from work under review.

| Developer need                           | Existing owner                                                                                                                  | What still needs proving                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Execute work off-thread                  | Worker thread and Runtime adapters already create native threads, validate messages, accept cancellation, and report shutdown.  | One common program description working through installed npm and JSR exports.                                                        |
| Execute work in a separate program       | Worker process and process channel already own process startup, byte framing, shutdown, and typed requests.                     | One application-owned loader for an ES module in the child, startup error reporting, and equivalent behavior across supported hosts. |
| Reuse workers                            | Activity worker and Activity process providers already use pools. Pool can limit opened resources and waiting borrowers.        | A clear way to connect free slots to the saved activity queue, including when a child becomes unhealthy.                             |
| Restart related children                 | The [supervision-tree draft](https://github.com/okikio/utils/pull/163) adds coordinated child replacement and ordered shutdown. | A pool and supervisor working together without both trying to replace the same child.                                                |
| Move large bytes over a thread link      | Worker stream already uses a dedicated MessagePort and lets the reader grant permission to send the next chunk.                 | Comparable byte limits for pipes and remote transfers. MessagePort transfer rules do not carry over to a subprocess.                 |
| Resume accepted work and recover replies | Workflow dispatch and history own activity claims and results. Actor stores own accepted commands and saved replies.            | Integrated proof across host loss, version changes, and a rejected write from an old route.                                          |
| Share worker time among tenants          | Scheduler has local weighted and hierarchical selection. Actor placement draft applies it when picking queues.                  | Fairness across several independent hosts, shared resource limits, and bounded delay for quiet tenants under sustained load.         |

See the [thread API](../../packages/worker/thread/mod.ts),
[process channel](../../packages/worker/process/channel/mod.ts),
[thread activity provider](../../packages/activity/worker.ts),
[process activity provider](../../packages/activity/process.ts),
[pool controls](../../packages/pool/types.ts), [worker stream](../../packages/worker/stream/mod.ts), and
[activity dispatch](../../packages/workflow/dispatch.ts). The route revision check is visible in the
[public actor-routing draft](https://github.com/okikio/utils/pull/160) and the
[Kaiju actor-routing draft](https://github.com/Kaiju-Ind/Utils/pull/201).

## A process that owns threads

A conversion service has two subprocesses. Each owns a pool of four threads. The service limits the whole
group to six active page conversions because they share CPU and scratch space. At steady state either process
can run work, but its four threads cannot let the service exceed six active conversions.

```mermaid
flowchart TD
  Q["Saved activity queue"] --> E["Registered execution capacity"]
  E --> PA["Process A<br/>4 local thread slots"]
  E --> PB["Process B<br/>4 local thread slots"]
  PA --> TA["Threads run page conversions"]
  PB --> TB["Threads run page conversions"]
  TA --> RA["Process A reports each result"]
  TB --> RB["Process B reports each result"]
  RA --> S["Current attempt saves the result"]
  RB --> S
```

Three hierarchies are useful here. Each answers a different question.

| Hierarchy                 | Question                                                           | Example                                                                                                         |
| ------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| Workflow and its children | Which saved steps make up this import?                             | The import starts one child workflow per document and combines the saved page results.                          |
| Native ownership          | Who starts, communicates with, and stops this resource?            | The service owns two subprocesses. Each subprocess owns its four threads and their resources.                   |
| Scheduler registration    | Where may a particular attempt run, and which shared limits apply? | A registered executor can take work only when its own capacity and every declared ancestor's capacity allow it. |

### Start with one thread pool per process

Two arrangements fit the existing interfaces. Pick one owner for each attempt.

1. **The outer executor claims work and sends it to a subprocess.** Use the existing Activity process provider
   and its typed stdin/stdout channel. The subprocess borrows a thread from its own pool for CPU-heavy work,
   then passes the result or failure back to the outer executor. The subprocess owns thread creation,
   cancellation, and return to the pool. A thread-local message port stays inside that process. Keep the outer
   Activity attempt ID and an inner request ID so a response cannot be attached to the wrong attempt.
   Cancellation travels down through the process channel and thread request. Cleanup is joined on the way back
   up. Keep a way to report status and request shutdown even when every execution slot is busy. Local controls
   and progress describe running work. The saved queue carries anything that must survive the process.
2. **The subprocess is itself an executor.** It registers with the Scheduler, claims saved activities, and
   uses the existing Activity thread provider inside the process. The service supervisor can start and stop
   that subprocess without forwarding each request. This arrangement fits separate deployments and allows the
   Scheduler to place work by host availability and registered capability. Register a whole process when its
   threads are interchangeable. Register an individual thread only when placement needs a real, named resource
   on that thread.

I would start with the first option for a local program that needs a process group, and the second for a fleet
of long-running activity hosts. Both let a process forward progress and final results from its threads. Both
use the existing thread and process protocols. A higher-level API could say “start this program in a process
with a pool of four threads” in deployment configuration. It should identify the program eligible for that
pool and the resource limits rather than imply that any submitted activity can start arbitrary native workers.

### Use the right limit at each level

A subprocess count, a thread count, and an activity concurrency count measure different things. The Activity
providers already distinguish physical pool size, simultaneous activity attempts per physical host, and
waiting acquisitions. The Scheduler can reserve activity space at each declared ancestor as it claims work.
That supports a shared cap of six while each subprocess contributes at most four. An opened thread might still
be idle, and a claimed attempt might be doing I/O. Neither count measures CPU time or file bytes. Apply
separate limits where those resources matter.

Scale up by starting and checking the additional process or thread capacity, then allowing the executor to
take more work. Scale down by reducing how much new work the executor can take, allowing accepted attempts and
cleanup to finish, and closing the threads or processes selected for removal. The existing executor resize
operation changes future claim capacity. A changed compute path or ancestor capacity follows the registration
rules, including a new registration number where required. Replacing an ancestor makes registrations under its
previous number ineligible for new claims and old results subject to rejection. The actual launch, resource
accounting inside a subprocess, and pool resize policy still belong to the host.

If a process disappears, the scheduler can eventually retry a saved attempt. Reclaiming the attempt and
proving that external work has stopped are separate checks. The operations guide already documents a
reservation for externally launched work that retains the slot until its controller confirms the launch has
stopped and cannot start again. Use that guarantee when a disconnected process might still have descendants
running. A replacement gets new execution resources and resumes from the saved activity input or progress.

**Avoid a circular wait for capacity.** Suppose six outer activities hold all six shared slots, then each
queues a separate child activity that must take a slot through the same cap. None can start, and all six
parents are waiting. Either use a thread already budgeted inside each activity, give the child work its own
independently reserved capacity, or make the wait a saved Workflow step that yields execution capacity. A
parent holding any pool loan should be able to explain where its child obtains capacity before you allow this
pattern.

The in-memory tests select a real thread or subprocess and checked that the correct host released its borrowed
resources. The PostgreSQL tests interrupt a coordinator process after one child activity had completed and
another was claimed. The tests check that a replacement reuses the completed step and runs the unfinished step
on a different resource instance. The thread case exercised a coordinator process that owned threads. The
tests cover placement and recovery separately from the proposed scale-up and scale-down controls.
[In-memory fixture](../../tests/hosts/nested.test.ts) ·
[PostgreSQL fixture](../../tests/workflows/nested/hosts.test.ts)

[Activity provider and ancestor limits](../workflows/17-placement.md#account-for-all-capacity) ·
[External launch reservations](../workflows/16-operations.md#keep-a-slot-while-an-external-process-may-still-be-running)
· [Thread provider](../../packages/activity/worker.ts) ·
[Process provider](../../packages/activity/process.ts)

## Media import with a crashed converter

An import accepts a document and returns a job ID. Saving the input reference and the first step makes it
possible to reopen the import after the page or worker disappears. The UI can show which stage is waiting,
running, or finished using saved progress and results. A thread parses document metadata. A subprocess runs
the converter. A pool of GPU hosts reads converted pages. The final step publishes an index.

```mermaid
flowchart LR
  Upload["Save input and return import ID"] --> Workflow["Workflow saves activity steps"]
  Workflow --> Parse["Thread pool parses metadata"]
  Workflow --> Convert["Process pool converts pages"]
  Convert --> Text["GPU workers extract text"]
  Parse --> Publish["Save and publish index"]
  Text --> Publish
  Publish --> Result["Read result by import ID"]
```

The workflow saves references to immutable inputs and outputs. If the converter writes pages to object storage
and then dies before returning, the retry reads the planned output reference and verifies what is already
there before producing it again. A useful output key includes the run, exact step, input version and
conversion settings. Upload temporary files first and publish the completed output with a conditional create
or an owner-controlled manifest. A new attempt must distinguish a complete output from a partial upload. Add
cleanup for files no saved result refers to, and allow enough time for a slow writer or a late retry before
deleting them.

If the job publishes an index or bills a customer, use a stable operation ID for the external action. Record
the intended action with the application result when the stores can share a transaction. A relay can then send
it repeatedly with the same ID. The receiver must check that ID, or the application needs a lookup or repair
procedure for an uncertain outcome. A worker restart by itself cannot tell whether a service accepted the
earlier request.

The host identifies the compatible implementation before taking work. Keep these values separate.

| Version or ID                 | What it protects                                                                                                           |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Program and activity versions | The operation the caller asked to run and the saved step a workflow can replay.                                            |
| Message format version        | Which requests, replies, stream operations and cancellation messages two hosts understand.                                 |
| Deployed build ID             | The exact code loaded, reported for rollout, diagnosis and recovery.                                                       |
| Attempt or claim ID           | Permission to record one result. A successful reply from an old attempt is still refused when its claim has been replaced. |
| Repeat-request ID             | The external action or accepted job that should only be applied once. It remains stable across attempts.                   |

Publish old and new workers side by side if work is still queued for the old activity version. Advertise what
each worker supports, and preserve a route to compatible workers until the old work drains or a deliberate
migration changes it. Keep an explicit error for “no compatible worker.” A retry should never quietly pick the
latest version after a deployment. A program loaded successfully can still be the wrong program for the saved
activity.

The existing import pattern is compatible with continuing to use Inngest. An Inngest step can call the same
activity implementation or a host using this worker program while Inngest owns step retry and progress.
Likewise, a Temporal Activity can use a local thread or process pool inside its Worker. In both cases, avoid
queueing the identical retry in Utils and the external workflow engine. If a step intentionally starts a
separate durable job, save its job ID and make the handoff explicit. Inngest documents separate limits for
active steps and available capacity on a connected host. Temporal documents retry progress saved through
accepted activity heartbeats. Those are useful models for telling the user when work waits and what a
replacement can resume.
[Inngest step concurrency](https://www.inngest.com/docs/durable-execution/flow-control/concurrency) ·
[Inngest connected workers](https://www.inngest.com/docs/durable-execution/deploying-functions/connect) ·
[Temporal activity failure and heartbeat handling](https://docs.temporal.io/encyclopedia/detecting-activity-failures)

## A busy actor with slow work

Consider one actor per tenant account that tracks reserved storage. Thousands of uploads arrive while an
expensive classification job runs for one of them. The actor should continue accepting and ordering commands
subject to its queue limit. A long classification should not hold the account's turn or delay every later
reservation.

1. The actor commits a short reservation across its state, reply, and request to start classification. Its
   reply contains a reservation ID and a progress lookup.
2. A workflow or activity runs classification in an isolated program using the reservation ID and an immutable
   object reference. It saves its output and sends a new actor command with that ID.
3. The actor accepts the completion only if the reservation is still current. It can release the reservation
   after a timeout or accept a cancellation while classification runs. A late completion follows a declared
   path, such as discarding the result and releasing any unused output.
4. A caller that loses the first reply can resolve the original command ticket. A relay that loses a send
   acknowledgment can repeat the command key without reserving space again.

Keep database transactions short and keep the worker program away from direct actor state writes. A quick,
repeatable calculation can be delegated to a thread only if the actor's total turn remains short and it still
compares the live claim when saving. The current Actor handler is synchronous. Offloading part of its
execution would require an explicit change to that contract. The recommended first step is to use effects or
activities for the slow work and come back with a new command.

Run many logical actor IDs on each host and share a pool across them. Leave a single writer for commands that
affect the same reservation total. Scale a large account by splitting queues only where the changes can commit
independently. For example, separate per-source import cursors while keeping one credit account. If a command
needs two independently stored actors, a workflow can coordinate reservations, timeouts and compensation
without holding one actor turn open while it waits for the other. Persist both reservation IDs and make
compensation repeatable.

Erlang's useful precedent is cheap logical work, supervised restart, and attention to message cost. Its
process and message-copying rules are specific to the VM. Use shared JS pools for native execution and use a
small logical handle for request ownership. Cloudflare likewise documents limits per Durable Object. Adding
hosts does not remove the single queue's ordering cost. Measure how the busiest actor affects quiet tenants,
not just the fleet average.
[Erlang process efficiency guide](https://www.erlang.org/docs/26/efficiency_guide/processes.html) ·
[OTP supervision](https://www.erlang.org/doc/system/sup_princ.html) ·
[Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/)

## A crawl that protects slow origin servers

Consider a crawler fetching ordinary pages, rendering a small fraction in browsers, and extracting data from
returned HTML. Fetching on its own mainly waits for I/O. Keep it on the service event loop with a connection
limit. Reuse browser processes under a separate limit for costly rendering. Send CPU-heavy HTML analysis or
text extraction to a thread pool. The crawler should still present one crawl ID and one progress view to the
user.

Use a Durable Actor for each origin's crawl state when ordering and saved cooldowns matter. Use a scheduler
for shared capacity across origins, tenants, and browser hosts. An origin may need both a start-rate limit and
a simultaneous-request limit. A distributed pool of browsers should never each give an origin the full
fleet-wide limit. Take the origin permit near the actual network start, and apply the destination's policy if
redirects are allowed. A render that can issue additional requests needs its own egress rule. If one origin
responds with a cooldown, save the next eligible time and release the worker slot while it waits.

Give interactive audits and bulk crawls different shares so one large crawl cannot take every browser slot.
When a browser dies, a resumed workflow retrieves the earlier fetch or render record by its job ID. If there
is no committed output, it can retry under the origin's current rate limit. A stale result from a browser that
was considered lost should not replace an already accepted crawl record. Deduplicate publication of the
resulting report separately from deduplicating crawl fetches.

This workload tests whether the API makes the easy thing safe and inexpensive. There are three different
resources to cap, and only two need native isolation. Adding browsers increases browser capacity. It does not
grant more permission to request a particular origin or increase the single owner's allowed rate.

## A host or region goes away

Start with a region that serves tenants with one authoritative database home each. A router finds the home and
the current route revision. The queue sends work only to eligible hosts that can reach that home, have the
right program version, and can still take work. A host owns admission, its pools, and cleanup. The store still
decides whether any host can save a result.

| Event                                                      | Required behavior                                                                                                                                                                                                            | What an operator can check                                                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Local thread or child exits                                | Join or retire the native worker. Retry only through the owner of the saved work.                                                                                                                                            | The old attempt is visible, the replacement has the same work ID, and a late reply cannot change the saved result. |
| One host stops accepting work                              | Withdraw its ability to take new work, then wait for active attempts to finish within the shutdown allowance.                                                                                                                | New work goes elsewhere. Old work either commits under its current claim or becomes eligible to retry.             |
| Region loses compute, database still reachable             | Pick a permitted replacement host and keep the same database home. Reclaim expired work there.                                                                                                                               | A replacement serves the same actor IDs and returns the existing replies.                                          |
| Network splits and the old primary may still accept writes | Stop starting writes through uncertain routes. Enable a replacement home only after the old writer has lost permission or the database provides decisive failover.                                                           | At most one home acknowledges new writes. If that cannot be proved, writes stay paused.                            |
| Move storage across regions                                | Disable old writes, drain or coordinate the effect relay, transfer state, queued work, replies and pending effects, then publish the new route revision. Pick an explicit accepted-data-loss limit and recovery-time target. | Old routes fail, same ticket works at the destination, and delivery resumes using the original repeat-request IDs. |
| New program revision rolls out                             | Register and warm the new pool before claiming its version. Continue serving old work until it drains or is deliberately migrated.                                                                                           | No job runs an incompatible decoder. Operators can see which versions still have waiting work.                     |

During graceful shutdown, stop claiming work before closing the worker pool. Join active native work and
cleanup within the host's allowance, then let the saved queue recover anything whose claim expires. A kill
during that sequence remains possible, so verify recovery from real forced termination. Kubernetes describes
separately how terminating Pods lose normal ready traffic and how their processes are stopped. A queue poller
must stop claiming on its own, even when the HTTP endpoint is already unready.
[Kubernetes Pod termination](https://kubernetes.io/docs/concepts/workloads/pods/pod-termination/)

Apply data location rules to inputs, outputs, progress, logs, and backups independently of compute placement.
Give the worker references it can read in an approved location, and keep resource names or data out of
diagnostics if they cannot leave that location. Store routes by stable account or actor ID. Cache a route only
as a lookup convenience. Compare the route revision at the store before writing. Cloudflare's distinction
between a location hint and a jurisdiction illustrates why scheduling preference and data residency should be
separate configuration.
[Cloudflare Durable Objects data location](https://developers.cloudflare.com/durable-objects/reference/data-location/)

Use OPFS for browser-local checkpoints, temporary output and resumable uploads. A browser restart can reopen
its own permitted data. Moving accepted work to another machine still needs shared storage or an explicit
upload. SQLite can serve a local host when its database and ownership arrangement can survive the restart
expected by that deployment. For multiple remote hosts taking work from a shared queue, test a
PostgreSQL-backed store before claiming that the same setup survives host loss.
[OPFS storage model](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system)

## High-throughput imports

Consider an illustrative workload of 120 documents per second, 20 pages per document, 8 MiB per document, and
12 ms of CPU per page. These are planning inputs.

- This is 2,400 pages per second and 28.8 CPU cores of continuous page work. At a target 70% utilization,
  start sizing around 42 cores for that stage alone. Conversion, checks, I/O, the coordinator and background
  work may require additional capacity.
- Inputs arrive at 960 MiB/s. Carrying each full input through two inter-process links would move about 1.88
  GiB/s before counting copies, replies or retries. Send approved storage references and use locality so
  several stages do not all fetch the same bytes across regions.
- A 30-second burst at 360 documents per second adds 7,200 waiting documents if processing stays at 120 per
  second. Their inputs total about 56.25 GiB. At the original arrival rate the queue will not shrink until
  workers have spare capacity. Keep waiting inputs in durable storage, cap accepted work, and give callers an
  explicit overload response when a tenant or the service reaches that cap.
- Large file sizes and CPU times vary. Match capacity to estimated cost or route large jobs to separate pools
  when measurements show small work waiting behind large work. Reserve some capacity for small interactive
  jobs and recovering systems. Track age of the oldest waiting job, queue wait by tenant and by file size, and
  progress during sustained overload.

### Spend capacity where it is used

Use one waiting queue per operation owner. A worker pool owns native sessions, which can be warm or busy. The
scheduler owns whether tasks wait and when tenants get a turn. Add limits for running attempts, waiting jobs,
bytes retained, CPU and accelerator slots, and downstream connections. A count of active tasks alone cannot
protect a host holding many 64 MiB buffers, or a GPU with a fixed model-memory limit.

Acquire local execution capacity and start a saved attempt without an indefinite wait between the two. When a
workflow waits for a timer, human review, or the reply to another saved job, release its execution slot. This
mirrors the distinction Inngest draws between concurrently running steps and workflows that are waiting.
[Inngest step concurrency](https://www.inngest.com/docs/durable-execution/flow-control/concurrency)

If a single tenant can spread requests across ten hosts, ten local limits can still allow too many requests
overall. Enforce global quotas at a shared scheduler or a durable owner that grants small expiring allocations
to hosts. Treat those allocations as limits for resources the hosts can actually spend. During a partition,
decide explicitly whether a host can spend only its remaining grant, or must pause. Never reuse an expired
grant to claim work as a current owner. Measure total grants and actual starts per tenant under retries and
disconnects.

Separate warm pool keys by operation/version and by permissions, resource profile, and tenant trust where
reuse would expose one tenant's data to another. Limit restarts and concurrent startups for a broken program
version so a bad rollout does not turn into a fleet-wide launch burst. A single child failure should usually
affect only that child. Use a coordinated restart when siblings depend on its live resources, such as a
consumer that holds a pointer to a replaced in-process index.

### Move the right amount of data

| Payload                        | Proposed default                                                                                    | Decision to validate                                                                                                                 |
| ------------------------------ | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Small checked request or reply | Use the existing typed request format.                                                              | Maximum frame bytes, decode cost, and whether a failing validation hooks up before any slot is held.                                 |
| Owned buffer on one host       | Let a caller explicitly transfer a supported buffer into a thread when it can give up access to it. | Confirm which buffer views alias the same storage and which buffers the runtime clones or detaches.                                  |
| Large file or cross-host input | Send a versioned reference and expected size. Fetch close to the worker with scoped access.         | Who may read it, how long it lives, and how stalled uploads or downloads release resources.                                          |
| Live stream                    | Allow the receiver to limit bytes in flight. A slow or stopped receiver releases the stream.        | Check cancellation, flow control, and cleanup separately for thread ports, child pipes, and network streams.                         |
| Many small work items          | Group into bounded batches with a size limit and a maximum wait. Keep an ID and result per item.    | Measure tail latency as batch size rises. A batch crash should repeat only incomplete items when the store can prove which finished. |

Node documents both transferable buffers and shared memory, and advises using a Worker pool to avoid launch
costs on each task. Worker heap limits do not cover all external buffers. Account for the actual retained
bytes and CPU separately from engine heap settings.
[Node worker threads and resource limits](https://nodejs.org/api/worker_threads.html)

### Make failures readable

| Situation                                                 | What the caller receives                                                                 | What remains true                                                                                                      |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| No compatible runtime, program, or permission             | A startup error naming the unavailable operation and requested host.                     | The request did not enter the worker. Startup resources are joined or explicitly reported as unconfirmed.              |
| Local pool full                                           | A capacity refusal before send, or a separately configured wait with a deadline.         | The saved scheduler can keep the job queued. Direct callers can back off or decide whether to submit it elsewhere.     |
| Program rejects valid-looking input for a business reason | A typed application result such as unsupported document or insufficient reservation.     | No crash restart is required for an expected result.                                                                   |
| Caller cancels before work starts                         | A cancellation result.                                                                   | No handler was started.                                                                                                |
| Caller cancels after work starts                          | Confirmation of cleanup when received, or an uncertain outcome if the worker disappears. | Cancellation does not undo changes already saved. Keep the work ID for lookup.                                         |
| Child exits after sending its response                    | The host uses the response only if it was accepted and saved by the current attempt.     | Any stale writer is refused. A restarted client reads the saved result rather than inferring it from the process exit. |
| Cleanup fails                                             | A failure that names the program and unsettled resource class.                           | A pool leaves that worker out of service and a supervisor keeps replacement within its configured safety rules.        |

Include job ID, operation and version, program build, tenant and region, attempt ID, queue wait, checkout and
launch time, bytes moved, run time, commit outcome, and cleanup time in the relevant logs or traces. Use
low-cardinality labels for metrics, and use per-job IDs in traces or structured logs. A progress notification
is display data. It does not prove a result was saved.

## Isolation, permissions, and trusted code

Choose isolation to match the failure you need to contain. Use an in-process worker for cooperative short
work. Use a thread to move CPU work off the caller's event loop. Use a subprocess for a separately scoped
runtime or to contain failures in a trusted native converter. Use OS-enforced restrictions, a restricted
container, or stronger isolation when the code or workload requires permissions different from the service
process. A subprocess alone does not provide those restrictions. Deno's permission documentation specifically
explains that child processes run with independent permissions.
[Deno permissions and subprocesses](https://docs.deno.com/runtime/reference/permissions/#subprocesses)

Use one explicit runtime choice per configured session. A browser can use a module Worker when its hosting
policy permits it. A process-capable host can launch an approved executable. If a caller asks for a process on
a browser, reject that choice. If deployment policy permits choosing among several approved modes, make that
selection visible before accepting work and record the chosen mode. Keep native entry points lazy so browser
builds do not pull in Node subprocess code.

Accept program entries only from application configuration or the deployed program list. Requests may select a
supported operation and carry checked data. They should never supply an arbitrary module URL, executable,
environment variables, or code. If a child needs storage, prefer a restricted resource interface or a scoped
object reference with a short lifetime. Keep tenant credentials out of program descriptions, default process
environments, output paths, and logs. Reserve stdout for protocol frames when using the existing process
channel. Apply a separate limit to stderr to avoid a noisy child consuming unbounded memory.

[TC39 Module Expressions](https://github.com/tc39/proposal-module-expressions), formerly Module Blocks, are
listed at [Stage 2](https://github.com/tc39/proposals#stage-2). They are a promising way to write a module
next to its launch call when a runtime can pass it to a compatible worker. Their design uses module imports
and explicit data instead of closing over local variables. That fits the same program description if we treat
it as another way to specify the entry. Treat that as an optional way to describe the module in a future host.
Keep the named export and the host’s launch policy separate. The executable, its available dependencies, and
its filesystem and network permissions still come from the host configuration. A transferable inline module
across an OS process would need its own runtime support and proof. Start with ordinary ES module entry files.
Investigate inline module or build-time extraction only after verifying import resolution, source maps,
browser content security policy, host support, and installed package behavior. Avoid a compatibility path that
serializes a closure and evaluates it on another host.

## What we would prove first

In the existing workflow drill, an activity's child process exits. The workflow retries that activity in a
different child process, and the final step combines the successful results. The drill uses in-memory workflow
dispatch and confirms the workflow/provider handoff. It leaves database durability, cross-region failover, and
the proposed launch API for separate tests.
[Existing workflow drill](../../tests/worker/orchestration.test.ts)

| Experiment                                                  | Evidence to collect                                                                                                                                                                                                                                                                               | Decision it controls                                                                              |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| One operation through existing thread and process providers | Same input produces the same checked reply. Startup failure, wrong version, caller cancellation and forced termination join cleanup or report uncertainty. Test emitted JavaScript and types from installed packages.                                                                             | Whether the common program description is useful without another worker protocol.                 |
| Import and replacement drill                                | Process a representative file. Stop the converter before writing, after writing but before returning, and after the workflow saves the step. Compare stored output and external sends by ID.                                                                                                      | Whether retry ownership and stable output references survive real worker loss.                    |
| Busy actor and delayed result                               | Drive one account with continual requests and give a quiet tenant a small queue. Cancel one reservation, crash a worker with open work, and deliver a late completion. Check actor state and replies from the store.                                                                              | Whether offloading slow work preserves per-actor ordering and tenant service.                     |
| Two hosts with a stale route                                | Disconnect one worker, replace compute with storage fixed, then run a separate storage move. Test the old route, a delayed completion and a queued effect. Record acknowledged commands and repeated deliveries.                                                                                  | Whether recovery keeps one current writer and one outcome for each ticket.                        |
| Load, burst, and drain                                      | Compare direct function, warm thread, warm process, and cold startup on matched work. Vary input size, queue pressure, pooling, batch size, and placement. Capture queue wait, throughput, p50/p95/p99 latency, CPU, memory peak, bytes copied, startup and cleanup time, and quiet-tenant delay. | Pool sizes, default byte limits, overload policy, and which validation work belongs on each side. |

Use a mixed workload with small and large files, a warm pool, a cold scale-up, one tenant burst, a stalled
reader and a forced host exit. Run long enough to see steady traffic and drain after the burst. Keep
correctness assertions ahead of timing. Use Mitata for focused host lifecycle and serialization comparisons,
and a separate end-to-end workload for queueing, traffic, and recovery. Do not infer cross-region performance
from two databases on one host. Pick acceptance thresholds from the application's latency and recovery goals,
then compare against an unchanged baseline.

Open decisions remain the shape of the reusable program description, whether to expose a one-shot convenience
on day one, how the scheduler reserves local slots without creating another queue, how much compatibility an
operation version implies, and whether a future fleet-wide capacity service is warranted. The first useful
slice is a single trusted operation opened through the existing thread and process providers on one host.
Revisit remote placement only after that slice can survive a lost child and still recover the correct result.
