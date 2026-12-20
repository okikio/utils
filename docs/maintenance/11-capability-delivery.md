# Review the Utils capability stacks

The observations stack lets a caller record a measured value, retain incomplete metadata, and explain a report after
a definition changes. The actor stack lets Kaiju callers recover the result of a sequenced command after a process
disappears. Each stack can advance independently after its own consumer and storage checks pass.

## Review and land in dependency order

| Stack | Change | Review it against |
| --- | --- | --- |
| Source ergonomics | Preferred Activity, request, reply, and policy names with compatibility aliases. | [Migration and call sites](04-consolidation.md). Test the former names and the new names against the same caller outcomes. |
| Observations 1 | Selection, structured query values, and reusable attribute declarations. | [Query](../../packages/query/README.md) and [Attribute](../../packages/capability/attribute/README.md). Compare focused imports and keep unknown values distinct from null. |
| Observations 2 | Meter recording and report aggregation, based on Observations 1. | [Receipt-to-report guide](../capability/effect/observations.md). The useful reference case keeps 30 attributed and 100 unattributed bytes. |
| Observations 3 | Archive writer and reader, based on Observations 2. | [Archive format and example](../../packages/capability/effect/meter/archive/README.md). Keep a saved policy explainable after changing the browser declaration. |
| Actors 1 | Kaiju Durable Actors, PostgreSQL storage, and package exports. | [Run actors](../workflows/20-actors.md) and [deliver effects](../workflows/21-actor-effects.md). Re-run real container replacement and sharded routing before the actor release. |
| Actors 2 | Acceptance work for new storage and deployment hosts, based on Actors 1. | [Hosting and failover](../workflows/22-hosting-plan.md), [warm workers and subprocesses](../workflows/23-worker-supervision-plan.md). Keep provider-specific adaptation behind supported capabilities. |
| Guidance | Ship the operation-oriented skills after their example imports are available. | Use a disposable consuming project to verify both Mise links, then open the example in the installed artifact. |

Use a separate PR per row that changes behavior. Open draft PRs against the parent slice in each stack. Run source, docs,
and package checks independently, then run installed consumers against the artifact produced from that revision. Use
the PostgreSQL and container jobs for storage claims. Once approved, rebase-merge from the bottom and retarget the next
PR onto the new base. Run the merged package revision through release CI when publication is authorized.

## Interpret the evidence

The local actor benchmark pre-admitted 24 commands and timed four workers that claimed and committed them. Each sample
checked every durable reply before contributing to the statistics. Across 24 samples per workload, one actor measured
34.75 ms p50 and 73.11 ms p95. Eight actors on the same database measured 17.70 ms p50 and 35.93 ms p95. The command path
also needs separate ingress, route lookup, pool checkout, admission, and reply retrieval measurements before a service
can turn these numbers into a latency objective.

The delayed-link worker replacement is a local container drill. Before proposing regional failover, run against separate
runtimes and actual route authority. The existing Rust tests prove older wire contracts still work. A Rust archive consumer
and an interoperable actor transition fixture need their own checks. Keep the historical archive specification tied to
the saved schema and verify existing receipts before introducing a production migration.
