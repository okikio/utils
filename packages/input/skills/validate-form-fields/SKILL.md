---
name: validate-form-fields
description: Use @okikio/input to preserve repeated form fields and validate submitted values against a schema.
---

# Turn a repeated form field into typed data

Read the submitted form with the forms adapter. Keep repeated controls together and convert text
such as age through the receiving schema.

[Package guide](../use-utils-input/SKILL.md) · [Public imports](../use-utils-input/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/input @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/input jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Validate a form with repeated fields

```ts runnable
import { forms } from '@okikio/input';
import * as schema from '@okikio/schema';
import { coerce } from '@okikio/schema';

const ProfileSchema = schema.object({
  name: schema.string({ minLength: 1 }),
  age: coerce.number({ integer: true, minimum: 0 }),
  tags: schema.array(schema.string()),
}, { unknownKeys: 'strip' });
// Browser form fields arrive as text. Repeated tags remain separate entries.
const values = new FormData();
values.append('name', 'Ada');
values.append('age', '37');
values.append('tags', 'writer');
values.append('tags', 'engineer');

// Declare the repeated field explicitly; validation converts age and checks the
// resulting object.
const checked = await forms.validate(ProfileSchema, values, {
  multiple: ['tags'],
});
if (checked.issues) {
  throw new Error(checked.issues.map(({ message }) => message).join('; '));
}
console.log(
  `${checked.value.name}: ${checked.value.age}; ${
    checked.value.tags.join(', ')
  }`,
);
```

Expected output

```text output
Ada: 37; writer, engineer
```

## Integrate and deploy

Export `ProfileSchema` from `profile.ts`. Pass the request's FormData to `forms.validate` in `save.ts`
with the repeated field names. Return issues to the form before saving anything.

Validate on the server even if the browser already checked the form. Post two tags and then a malformed
age in staging. Check that the first submission stores both tags and the second leaves the record
unchanged.

## Check the behavior

Submit two tags and an invalid age. Show issues before updating state. For live keys or gestures,
release the listeners when the view closes.
