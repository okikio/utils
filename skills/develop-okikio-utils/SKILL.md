---
name: develop-okikio-utils
description: Develop or review a Utils API, package export, example, or runtime integration. Use for paired public and Kaiju ports, durable execution, and package boundary changes.
---

# Develop Utils

Start with a concrete caller and expected result. Read the owning package README,
npm and Deno exports, and the closest runtime and type tests. Look for an
existing owner before adding a utility.

For durable work, identify who owns the ticket, cancellation, state commit and
cleanup. Verify what happens after the caller stops waiting or the worker exits.
Follow the hosting plan for provider-specific proof.

For observations, start with a reading missing one attribute. Verify that the
quantity survives recording and a report can show that contribution as
unattributed. Show raw and checked values when explaining a schema or codec.

For a new name, read the next operation at real call sites. Verify focused and
umbrella imports through installed packages. Review one actual runnable example
for its first action, expected output, failure and recovery.

Use the [package directory](https://github.com/okikio/utils/blob/main/docs/01-packages.md)
and [hosting plan](https://github.com/okikio/utils/blob/main/docs/workflows/22-hosting-plan.md).
