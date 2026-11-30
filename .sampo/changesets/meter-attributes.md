---
'npm/@okikio/capability': minor
'npm/@okikio/utils': minor
---

Declare `attributes` on a meter to give each reading attribute one name, type and cardinality. A missing required
attribute or a wrong type rejects the reading. Unknown attributes stay and cause one warning. A `low` attribute keeps
at most `limit` distinct values per hour. Use `meter.readAttributes()` to copy deprecated names to their replacements,
and `meter.groupAttributes()` to get the attributes a rollup may group by.
