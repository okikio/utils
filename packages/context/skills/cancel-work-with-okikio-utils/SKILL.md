---
name: cancel-work-with-okikio-utils
description: Set a deadline, stop waiting, or release resources with @okikio/context. Use when adding cancellation to an import, HTTP call, stream, worker, timer, or nested operation.
---

# Cancel work and release its resources

1. Identify the code that starts the operation and owns cleanup. Keep its context in an `await using` scope.
2. Use a child for a separately owned step. Use `timeout()` when a step needs a shorter deadline. Pass the child's
   signal to the API that does the work and await disposal at the owner.
3. Use `observe(signal, promise)` when the caller may stop waiting while another owner still controls the work.
   Verify cleanup through that owner's completion or disposal.
4. Test cancellation during a wait and during cleanup separately. Use a test clock to advance logical deadlines
   explicitly. Use the installed Context README for child ownership, snapshots, and host cancellation.

Open the [cancel work and release its resources example](references/cancellation.md) before choosing a call site. Use public imports from the project's
installed version and run its type check and tests.

Install with `npm install @okikio/context` or `deno add jsr:@okikio/context`. [Package guide](../use-utils-context/SKILL.md) · [Public imports](../use-utils-context/references/imports.md)
