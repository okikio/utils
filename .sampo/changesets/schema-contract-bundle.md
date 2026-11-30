---
'npm/@okikio/schema': minor
'npm/@okikio/utils': minor
---

`@okikio/schema/contract` exports bundles. `bundle()` writes an index with a SHA-256 digest of the canonical JSON of each
contract, and `verify()` checks a bundle read back from files. `derive()` builds the cases of a newer writer (an unknown
field and an unknown open enum value), and `document()` now runs them. `diff()` classifies each change as additive,
deprecating or breaking.
