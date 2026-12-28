---
name: validate-data-with-okikio-utils
description: Validate incoming records and encode values for storage or HTTP with @okikio/schema. Use when checking untrusted JSON, designing a schema or codec, reusing a Standard Schema validator, or converting timestamps.
---

# Validate data at a boundary

1. Choose the value the application needs. For an invoice ID, keep the string on both sides and validate it.
   For an invoice timestamp, decide whether the application needs text or a Date.
2. Call `schema.parse()` if you only need to validate incoming data. Use `codec.read()` and `codec.write()` when a
   boundary accepts a schema or a codec. Wrap a third-party validator with `codec.identity()` only when it returns
   its own output unchanged on a second validation. Use `codec.define()` when the two directions have different forms.
3. Add a success example with the actual returned value and an invalid-input case. Check both directions before
   wiring the result to HTTP, a queue, or storage.
4. For an object, decide who owns unknown fields and test that choice. When a field can be absent, test absence
   separately from a present invalid value.

Open the [validate an invoice id example](references/invoice-ids.md) before choosing a call site. Use public imports from the project's
installed version and run its type check and tests.

Install with `npm install @okikio/schema` or `deno add jsr:@okikio/schema`. [Package guide](../use-utils-schema/SKILL.md) · [Public imports](../use-utils-schema/references/imports.md)
