---
npm/@okikio/activity: minor
npm/@okikio/authz: minor
npm/@okikio/capability: minor
npm/@okikio/format: minor
npm/@okikio/http: minor
npm/@okikio/scheduler: minor
npm/@okikio/server: minor
npm/@okikio/storage: minor
npm/@okikio/telemetry: minor
npm/@okikio/worker: minor
npm/@okikio/workflow: minor
---

Start local providers and workflow workers without empty resource collections or unused handler lists. Use `jobs.submit` for a job alone. Use `jobs.transaction` to save a record and its job together. Drain workers and migrate PostgreSQL to revision 9 first. Retrying the same scoped key with the same request and policy returns the saved result until the run is pruned. Use resource.handler for a lazy factory or resource.borrow for an existing client. Add checks and effects to an existing context, bind a single permission, open an endpoint service or local queue, and send a single worker request. Read CSV columns by key, parse an incoming request directly and report telemetry with a callback. The lower-level entry points remain available.
