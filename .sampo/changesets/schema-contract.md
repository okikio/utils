---
'npm/@okikio/schema': minor
'npm/@okikio/utils': minor
---

Use `@okikio/schema/contract` to export a schema as a portable contract. `define()` names a schema with an id and a
major version and adds limits and shared cases. The `portable` profile fails the export at a closure default, a refine,
a transform, a guard or `unknown()`. Named rules (`instant()`, `safeInteger()`, `decimal()`, `length()`, `json()` and
`open()`) replace those closures. `schema.defaults()` also accepts a constant JSON value, which the input projection
carries as `default`.
