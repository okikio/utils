---
'npm/@okikio/capability': minor
'npm/@okikio/workflow': minor
'npm/@okikio/storage': patch
'npm/@okikio/utils': minor
---

Stored contracts now read tolerantly, so a newer writer that adds a field does not break an older reader during a
rolling deploy. Meter readings and the new `EffectEncodedSchema` keep unknown fields. `placement.StoredSelectionSchema`
reads saved placement with every rule of `SelectionSchema` but ignores unknown fields, and storage and the executor use
it. Workflow inspection results drop unknown fields instead of rejecting them. Caller input stays strict.
