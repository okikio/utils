---
'npm/@okikio/schema': minor
'npm/@okikio/utils': minor
---

Use `@okikio/schema/wire` to read stored and wire data without breaking on schema changes. `wire.object()` keeps
unknown fields. `wire.versioned()` reads every published revision, migrates it to the latest and writes only declared
fields. `wire.deprecated()` marks a field that is still read but no longer written. The default object policy of
`@okikio/schema` does not change.
