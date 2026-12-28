---
name: build-okikio-actors
description: Design or use a durable actor work queue, add a scheduled command, recover a ticket, or integrate a sharded actor with a workflow.
---

# Build Durable Actors

1. Define the state that belongs to one queue. Give the application a stable actor ID and each requested change a separate command key. Write a handler that computes state and reply from checked data.
2. Select a store using the [queue and recovery guide](references/queue.md). Compose a SQLite store for local workers or a PostgreSQL store for networked workers and an atomic outbox.
3. Return the ticket after `submit()`. A replacement worker uses the same store and scope. Clients use `status()` or `wait()` with their ticket. They can stop waiting without removing work.
4. Use `schedule` to set one delayed command in the same queue. Use a scheduler or workflow for a collection of named deadlines, calendar rules or cross-system steps.
5. Keep the order of a queue with its storage authority. Partition a logical service when independent lanes can progress independently. Write down where a workflow records each cross-partition receipt.
6. Test retries with the same key, lease expiry, worker replacement, and missing replies. Run the test against the engine you plan to run in production.

Use the [tenant and placement guide](references/placement.md) to separate worker capacity from the queue's write authority.

Run the [reservation and replay example](references/workflow.md) to see an actor ticket carried across two activities.
