# Choose imports by the work the application needs

An invoice import accepts a CSV file, validates each invoice, and submits a bounded batch. Its caller gets a durable
job ID and can reconnect. An operator sees accepted rows and measured bytes, including records whose source region
was missing. Start with the smallest path that supports that outcome.

| Operation | Owners to compose | When another approach fits |
| --- | --- | --- |
| Decode input and retain field errors | Format reads CSV, Streams owns input lifetime, Schema checks rows, Result describes failed rows, and Collection groups accepted output. | Use the format tool you already maintain when it supplies the required streaming and cancellation contract. Keep existing Zod or Valibot validators when a common Standard Schema interface is enough. |
| Expose a typed HTTP boundary | Env reads configuration, Authz checks caller permissions, HTTP owns request and response values, Server declares endpoints, and Hono mounts them into a Hono application. | Use Fetch and your existing router when a typed service contract adds little value. |
| Keep cancellation and cleanup predictable | Context owns scope lifetime, Dispose owns cleanup, Duration expresses time budgets, Runtime provides host factories, and Streams closes and unlocks readers. | A small request can use just an AbortSignal and a finally block. |
| Limit and distribute work | Scheduler admits work under capacity, Pool leases expensive resources, Task composes local work, Worker isolates thread and process execution, and Input carries user interaction. | Prefer a single existing queue or pool if it already provides both required capacity and cleanup. |
| Survive retries and process exits | Workflow owns durable progress, Activity defines checked external work, Storage holds work and receipts, and Capability defines effects and resources. Use SQL to inspect relational query behavior and Query to accept typed filters. | Keep an existing Temporal or Inngest orchestration when it owns production replay. Integrate a Utils activity, store, or report at the boundary you need. |
| Explain an outcome | Capability attributes, meter and aggregation retain quantities with incomplete metadata. Telemetry observes the operation. Use Hash for a content checksum where the document format requires one, and retain the source receipt for audit. | Existing observability or analytics libraries can keep ownership of dashboards and transport. |
| Adopt incrementally | Use the Utils umbrella to explore the same focused subpaths. Prefer installing only the focused packages in applications that need a small subset. | Native language APIs fit a caller with no cross-runtime or durability requirements. |

Across the flow, HTTP returns a workflow ticket after the import request is saved. A workflow activity borrows a
connection from Pool, reads a bounded CSV batch through Format and Streams, and checks invoice values with Schema.
Each committed batch has a stable key. The workflow records the result before acknowledging it to the caller, and the
display can aggregate raw measurements after a reconnect.

The [package directory](https://github.com/okikio/utils/blob/main/docs/01-packages.md) links the authoritative
guides. Its focused package README tables cover the public submodule imports. Use the
[composition guide](https://github.com/okikio/utils/blob/main/docs/03-composition.md) to start from a task.
