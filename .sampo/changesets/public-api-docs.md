---
'npm/@okikio/activity': patch
'npm/@okikio/context': patch
'npm/@okikio/hash': patch
'npm/@okikio/sql': patch
'npm/@okikio/storage': patch
'npm/@okikio/task': patch
'npm/@okikio/telemetry': patch
'npm/@okikio/workflow': patch
'npm/@okikio/collection': patch
'npm/@okikio/capability': patch
'npm/@okikio/server': patch
---

Every public export now has TSDoc, and `mise run check:docs` keeps it that way. Each package `/types` entry now
names the types that its public API uses from other packages. Where two types have the same name, the entry uses a
clear alias, for example `TelemetryValue`, `SchemaInput`, `CodecEncoded`, `EngineAlgorithmType` and the `Session*`
schemas in `@okikio/storage/types`.

`@okikio/sql/types` now names the `fn` groups `rows`, `time`, `numbers`, `text` and `system` as types.
The catalog, resource and server middleware brand symbols are now exported, so declarations can name them.
The hash native backend looks up `node:crypto` on the first call. Importing a hash module does no lookup.
