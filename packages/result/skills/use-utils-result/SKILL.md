---
name: use-utils-result
description: Return expected failures as typed values callers can inspect and handle. Use when integrating or debugging @okikio/result in TypeScript.
---

# @okikio/result

Return an expected problem as data so the caller can choose a recovery. Narrow on `ok` before reading the payload. Keep unexpected exceptions visible to the owner of the operation.

Install with `npm install @okikio/result`
or `deno add jsr:@okikio/result`.

## Report a missing contact name

Return `ok` or `fail` at the check. Read the result directly at the UI boundary. Use `map`
between those points to change only the successful value.

```ts
import { fail, ok } from '@okikio/result';

function checkContact(name: string) {
  return name.trim() ? ok({ name: name.trim() }) : fail('Supply a name');
}

const checked = checkContact(input);
console.log(checked.ok ? checked.value.name : checked.failure);
```

## Run the example

- [Return a validation failure to the caller](../return-validation-failures/SKILL.md)

## Look up an API

[Handling success and failure](references/overview.md) · [Failure](references/failure.md) · [All imports](references/imports.md)
