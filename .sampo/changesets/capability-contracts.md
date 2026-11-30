---
'npm/@okikio/capability': minor
'npm/@okikio/utils': minor
---

Use `@okikio/capability/effect/export` to export portable contracts for other languages: the effect envelope, the
meter reading and the session reference and policy. `effects(definitions)` builds one envelope contract per effect. The
meter timestamp now uses the named rule `rfc3339-instant`, which accepts and rejects the same values as before. The
session policy default of `maximumBorrows` is now the constant `1`, so other languages apply the same default.
