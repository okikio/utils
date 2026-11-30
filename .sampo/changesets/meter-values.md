---
'npm/@okikio/capability': minor
'npm/@okikio/utils': minor
---

Declare `value: 'integer'` or `value: 'decimal'` on a meter to keep its readings exact. An integer above 2^53 and every
decimal travel as base-10 text with `revision: 2`. Use `meter.value()` to read the exact bigint or decimal text. A meter
without a value kind keeps plain numbers, so stored readings keep their meaning.
