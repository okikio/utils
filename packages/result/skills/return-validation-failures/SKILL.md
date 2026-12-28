---
name: return-validation-failures
description: Return a recoverable validation failure with @okikio/result. Give each expected rejection a value the caller can act on.
---

# Return a validation failure to the caller

Give each expected rejection a value the caller can act on. Branch on ok before reading value or
failure. Leave unexpected defects visible to the surrounding error boundary.

[Package guide](../use-utils-result/SKILL.md) · [Public imports](../use-utils-result/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/result @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/result jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Return a recoverable validation failure

```ts runnable
import * as schema from '@okikio/schema';
import * as result from '@okikio/result';
const ContactSchema = schema.object({ name: schema.string({ minLength: 1 }) });
async function checkContact(input: unknown) {
  const checked = await schema.validate(ContactSchema, input);
  return checked.issues === undefined
    ? result.ok(checked.value)
    : result.fail('Correct the contact name');
}
for (const input of [{ name: 'Ada' }, { name: '' }]) {
  const checked = await checkContact(input);
  console.log(checked.ok ? checked.value.name : checked.failure);
}
```

Expected output

```text output
Ada
Correct the contact name
```

## Integrate and deploy

Export `checkContact` from `contacts.ts`. Branch on `checked.ok` in `save.ts` before reading the value.
Return a correctable message to the form for the failure case and let unexpected infrastructure errors
reach the host.

Run the empty-name case against the live form handler in staging. It should show a field error and leave
storage untouched. Monitor infrastructure exceptions separately so invalid submissions do not trigger
retries.

## Check the behavior

Pass one valid contact and one malformed contact. Check that the failure tells the caller what to
correct. Keep diagnostic logging independent of this decision.
