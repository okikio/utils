---
npm/@okikio/context: minor
npm/@okikio/capability: minor
---

Call `ctx.check(rule)` and `ctx.emit(event, value, options)` directly on the scopes that supply those operations. Use `context.extend(request, fields)` to add fields without changing the request or starting a new lifetime. `context.view` remains available. Bind operations with `context.method` when they need to see the new fields.
