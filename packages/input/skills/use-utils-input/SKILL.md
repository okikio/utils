---
name: use-utils-input
description: Read browser forms, keyboard shortcuts, and gestures as application input. Use when integrating or debugging @okikio/input in TypeScript.
---

# @okikio/input

Choose the adapter that owns the event or payload. For forms, name each repeated key before validation. Convert text to numbers at the schema boundary.

Install with `npm install @okikio/input`
or `deno add jsr:@okikio/input`.

## Validate a form with repeated tags

Pass the FormData through unchanged. Declare repeated fields with `multiple`. Converting entries
to an object first discards earlier values for the same name.

```ts
import { forms } from '@okikio/input';

const checked = await forms.validate(ProfileSchema, data, {
  multiple: ['tags'],
});
if (checked.issues) return new Response('Check the form', { status: 400 });
```

## Run the example

- [Turn a repeated form field into typed data](../validate-form-fields/SKILL.md)

## Look up an API

[Forms](references/forms.md) · [Devices and input sources](references/devices.md) · [All imports](references/imports.md)
