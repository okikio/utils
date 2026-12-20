---
name: compose-okikio-utils
description: Combine Utils packages for imports, APIs, concurrent execution, durable work and measurement. Use when deciding which owners and public submodules to compose or whether an existing library is enough.
---

# Compose Utils

1. Pick one operation and identify its input, typed outcome and cancellation owner. Use a focused import when the operation has a single owner.
2. Trace a request through the [composition guide](references/operations.md). Follow each package README to choose the focused public subpaths and confirm the chosen behavior.
3. Separate validation from conversion. Use Schema for shared rules, codecs or portable contracts. Keep Zod or Valibot when the project already knows those schemas and needs their validation. Use a Standard Schema adapter only when a Utils boundary needs it.
4. Use Context for a caller's lifetime. Choose Pool for scarce reusable resources, Scheduler for admission and capacity, and Worker for runtime isolation. Durable queues own work after the caller exits.
5. Teach the assembled path with one real input, a successful result and a failure with recovery. Verify the example against the package exports you install.
