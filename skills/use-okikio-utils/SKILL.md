---
name: use-okikio-utils
description: Choose, install, and use the public APIs of @okikio/utils and its individual packages in an application. Use for package selection, public imports, runtime support, cancellation, or cleanup.
---

# Use Okikio Utils

1. Identify the caller's operation and runtime. Choose the narrow package that owns the behavior.
2. Check the installed release's export map and runtime requirements before choosing an import. Follow the
   [installation guide](references/install.md).
3. Decide which caller owns cancellation and cleanup. Read the [lifetime guide](references/lifetimes.md) when work
   uses a timer, stream, or resource.
4. Verify success and failure in the application's runtime. Run its lint and type checks.
