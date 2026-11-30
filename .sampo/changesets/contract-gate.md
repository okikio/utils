---
'npm/@okikio/schema': minor
'npm/@okikio/capability': minor
'npm/@okikio/utils': minor
---

Export the integer and decimal meter kinds as portable contracts.

- `@okikio/schema/contract` adds the named rule `integer-string` and its reader `integer()`. The rule `decimal-string`
  accepts the optional limits `digits` (all digits) and `scale` (digits after the point), as in
  `contract.decimal({ digits: 38, scale: 2 })`.
- `@okikio/capability/effect/meter/schema` checks integer and decimal values with these named rules instead of a
  pattern and a closure, so the schemas export to other languages. The accepted values do not change.
- `@okikio/capability/effect/export` adds the contracts `capability.meter.reading.integer` and
  `capability.meter.reading.decimal`, and `meters(definitions)`, which builds one reading contract per meter with its
  own value kind and scale.
