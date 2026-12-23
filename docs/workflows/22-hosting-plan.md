# Host the same workflow on different runtimes

A customer submits a download and gets a job ID. The server can restart while it waits for that download. On return, the customer should see the same job and outcome. A cart or device has a different lifetime. It accepts commands over time at one address and commits each turn in order.

Use a Workflow for work that advances toward a result. Use a Durable Actor when today's request needs the state left by yesterday's request. One workflow can send a command to an actor. One actor can enqueue an effect that starts a workflow. Keep a receipt for each handoff.

## Decide who owns recovery

The existing Workflow runner uses the Utils history and storage interfaces. Durable Actors use their own mailbox, state, lease and receipt contract. Applications own identity, authorized routes, storage connections, migrations and caller retry keys. Workers own temporary compute. In the PostgreSQL actor adapter, one transaction checks the lease generation and commits the state, reply and configured outbox entries.

A first provider bridge calls a bounded Utils Activity or actor turn. A later native adapter can translate a declared subset of instructions into provider-owned history. Assign exactly one authority for each history, timer, retry and cancellation decision. Reject unsupported operations before admitting a run.

| Host | First bridge | Required proof |
| --- | --- | --- |
| Self-hosted Node, Deno or Bun | Run with the existing Runtime factories and an explicit store. | Kill a worker before and after commit. Verify one authorized transition and the same reply on retry. |
| Azure Durable Functions | A generator schedules an Activity wrapper. | Replay from recorded history. Check timers, cancellation and idempotent effects. [Azure constraints](https://learn.microsoft.com/en-us/azure/azure-functions/durable/durable-functions-code-constraints) |
| Cloudflare Workflows | A native step invokes a bounded Activity. | Test a retry, native event wait and redeploy. Keep I/O inside the step that owns it. [Workflow rules](https://developers.cloudflare.com/workflows/build/rules-of-workflows/) |
| Cloudflare Durable Objects | An object address may host an actor store. One alarm wakes the mailbox. | Validate atomic admission, repeated alarms, reactivation, and receipt recovery after a lost reply. [Alarm contract](https://developers.cloudflare.com/durable-objects/api/alarms/) |
| Vercel Workflows | A compiled step calls a focused Utils Activity or remote endpoint. | Suspend across redeploy, then check compiler boundaries and stable idempotency keys. [Vercel Workflows](https://vercel.com/docs/workflows) |
| AWS Step Functions | Translate a supported finite graph to Standard state-machine tasks. | Exercise task timeout, retry, callback identity and redrive. Assess Express under its own execution semantics. [Workflow types](https://docs.aws.amazon.com/step-functions/latest/dg/choosing-workflow-type.html) |
| AWS Lambda durable functions | A checkpointed step invokes a bounded Activity. | Pin the executing version, replay after a killed invocation, and prove that the external effect key survives the retry. [Lambda durable execution](https://docs.aws.amazon.com/lambda/latest/dg/durable-functions.html) |
| Temporal | A replay-safe workflow schedules a checked Activity. | Replay an exported history and prove version compatibility and cancellation before adding native mappings. [TypeScript history walkthrough](https://docs.temporal.io/encyclopedia/event-history/event-history-typescript) |

Preserve existing Inngest integrations. The provider bridge, a provider-native history adapter, and an alternative actor store each have distinct acceptance tests.

## Move compute and storage deliberately

Start with one region and one write authority per actor address. Moving a worker can leave storage fixed. Moving storage requires a fenced transfer of the mailbox, state, replies, alarms and pending effects before the new route accepts writes. A stale claimant and a stale route must fail to commit. Operators own database credentials, backup and restoration. Applications own tenant placement and residency policy.

A SQLite adapter needs independent-connection contention, restart and atomic settlement with effects tested on real SQLite. Distributed SQL needs separate evidence for lease time, staleness, and failover behavior. OPFS is a candidate for local checkpoints and transfer artefacts only after real browser quota, writer exclusion, eviction and recovery tests.

## Test where each failure can occur

Use a counter for exact verification and a crawl frontier for skewed workloads. Give each accepted command a stable
ticket. Keep a reference log of submitted tickets, committed state versions, and delivered effect keys. Compare the
database receipts and downstream idempotency records with this log before calculating latency.

| Drill | Barrier and action | Authoritative result |
| --- | --- | --- |
| Replace compute | Pause a claimed turn before settlement. Stop the container and wake a worker with a delayed link to the same primary. | The new worker settles under a higher generation. The old result cannot overwrite state. |
| Break a route | Warm route caches, fence the source primary, promote the destination, then resume a client holding the old route. | The stale route cannot acknowledge a write. The rebound client retrieves the same ticket or can submit the same key. |
| Replay a downstream effect | Let the recipient commit, hold its acknowledgement, then kill the relay. | A replay uses the original destination and key. The downstream recipient retains one accepted consequence. |
| Move an actor | Pause after copying a snapshot but before destination activation. Submit an ordered alarm and a command. | One write owner admits both. Activation starts only when the destination has the final receipt, alarm, and effect positions. |
| Overload a hot address | Mix one hot actor with idle and moderately busy actors, then kill a worker during the burst. | Compare mailbox lag, head age, pool checkout p95, and the unaffected actors' latency. Reject or queue explicitly at the limit you advertise. |

Use pinned PostgreSQL and Node container images. Wait for observable claim and acknowledgement barriers instead of fixed
sleeps. Tear down only the containers and networks created for the run. Report warm and cold route resolution, pool
checkout, admission, turn, receipt read, and effect delivery separately. Use the same payload, parallelism, and completed
receipt count when comparing one hot address, many addresses, and several shards. Publish failure counts with tail latency.

An in-region database lag proxy can teach you how long a lease lasts and how timeouts interact. A second deployment
needs its own cross-region exercises and declared recovery-time and recovery-point objectives. PostgreSQL shard routing
can be verified independently of primary promotion. On SQLite, prove transactions across independent connections and
restarts with the same receipt fixture before claiming a second durable backend.

## Proposed PR order

| PR | Parent | Exit evidence |
| --- | --- | --- |
| Port actor source and exports | main | Typed counter, ticket recovery, real PostgreSQL and independent installed imports. |
| Verify failover and recovery | Actor source and exports | Fencing, alarms, effect replay, compaction, containers and recorded performance. |
| Bound restart and host reuse | Actor source and exports | Thread and process requests have equivalent cancellation and close receipts under saturation. |
| Bridge one hosted Activity | Actor source and exports | An interrupted provider step resumes and uses the same effect key. |
| Add hosted history or actor storage | Relevant provider bridge | The adapter passes the advertised subset of the history or store contract probes. |
| Add a Rust consumer | Actor source and exports | TypeScript and Rust agree on portable state, command, reply and receipt fixtures. |

Publish host acceptance claims only after checking the installed artifact, a disposable deployment and cleanup. See the [worker plan](23-worker-supervision-plan.md) for the local execution boundary.
