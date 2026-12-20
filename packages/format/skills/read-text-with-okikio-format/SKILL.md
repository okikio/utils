---
name: read-text-with-okikio-format
description: Choose a Format submodule to parse CSV, JSON, JSONC, JSON Lines, XML or YAML and validate decoded records before saving them.
---

# Read and validate uploaded text

1. Ask whether the upload is one document or a stream of independent records. Use YAML or JSONC for configuration, and JSONL when records can be imported as they arrive.
2. Keep storage and request ownership with the application. Decode bytes as text and use a streaming parser when one record can be processed before the rest of the input arrives.
3. Use the focused import from `@okikio/format`. Use its CSV entry for discovery and row constraints, or the CSV Standard Library entry for upstream options.
4. Validate parsed data against the application's schema before saving it. The [import example](references/import.md) shows how to read a split record and check it.
5. Report an invalid line as a failed import. If the application saves records incrementally, it owns the retry keys and partial progress.
