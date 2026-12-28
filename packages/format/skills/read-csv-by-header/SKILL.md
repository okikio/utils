---
name: read-csv-by-header
description: Use @okikio/format/csv to look up a column by header when an export can reorder fields or include quoted commas.
---

# Read a quoted CSV field by header

Use `csv.parse` for a complete string. Resolve the column by its normalized key so a reordered export
still works. Use `parseStream` with `await using` when the input is large.

[Package guide](../use-utils-format/SKILL.md) · [Public imports](../use-utils-format/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/format`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/format
deno check main.ts
deno run main.ts
```

## Read quoted records without assuming a column order

```ts runnable
import * as csv from '@okikio/format/csv';
const text = [
  'Company,Email,Note',
  '"Ada, Inc.",ada@example.com,"hello, world"',
].join('\n');
const document = csv.parse(text, { headerRow: 1 });
// Select by the parsed header key so a changed column order does not select the
// wrong field.
const email = csv.column(document, 'email');
console.log(document.columns.map((column) => column.key).join(','));
console.log(document.rows[0]?.values[email.index]);
```

Expected output

```text output
company,email,note
ada@example.com
```

## Integrate and deploy

Wrap `csv.parse` in `contacts.ts` and look up the normalized email column once. In `import.ts`, validate
each address before writing. Report a missing column before the first write.

Run the importer where the file arrives. Bound upload size before reading a whole string. Test a quoted
comma, reordered columns and a missing header with the same deployed parser.

## Check the behavior

Try a missing email header and a quoted comma. Check diagnostics before mapping cells to a contact.
The sitemap, robots and CSS modules each interpret a different document format.
