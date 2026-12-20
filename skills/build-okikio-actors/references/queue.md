# Connect the work queue and the caller

A workflow reserves inventory for an order. The inventory actor has one ID per SKU. The workflow calls an activity
which submits `{ quantity: 2 }` to the actor with the stable key `order-712:reserve:sku-9`. Persist the ticket as the
activity result. A retry with that key and the same quantity returns the same ticket. The workflow can read the
committed result on its next step and decide whether to charge the order.

| Need | Choose |
| --- | --- |
| Local file and workers on one host | `@okikio/storage/actors/sqlite`, with the application owning the connection |
| Networked workers and effects committed with replies | `@okikio/storage/actors/postgres` and its outbox |
| CPU isolation for a turn | `@okikio/worker/thread` or `@okikio/worker/process/channel` behind a worker owner |
| Durable multi-step work that can wait for other systems | `@okikio/workflow` and declared Activities |

The turn computes the change. The current storage claim commits it. If the worker exits while calculating, a later
worker can claim the same head and recompute it. A queue on another shard has its own order. Use a workflow, explicit
idempotency keys, and persisted tickets to coordinate across queues.

Use the [actor work guide](https://github.com/okikio/utils/blob/main/docs/workflows/24-actor-work.md)
for SQL, effect and storage movement decisions.
