---
name: use-utils-format
description: Parse CSV, sitemaps, robots.txt, and CSS into structured data. Use when integrating or debugging @okikio/format in TypeScript.
---

# @okikio/format

Choose the parser that understands the input syntax. For bounded CSV, parse the header before looking up a field. For large inputs, consume rows from `csv.parseStream`.

Install with `npm install @okikio/format`
or `deno add jsr:@okikio/format`.

## Read a column by header

Use `csv.column` for a required key. It throws if the key is missing. For optional data use
`document.columns.find` and handle absence. Reuse the index for every row, including streamed
rows.

```ts
import * as csv from '@okikio/format/csv';

const doc = csv.parse('name,city\nAda,London', { headerRow: 1 });
const city = csv.column(doc, 'city');
console.log(doc.rows[0]?.values[city.index]);
```

## Choose a task

- [Read a quoted CSV field by header](../read-csv-by-header/SKILL.md)
- [Handle quoted CSV records](../import-csv-with-okikio-utils/SKILL.md)

## Look up an API

[CSV](references/csv.md) · [CSV rows and diagnostics](references/csv/types.md) · [All imports](references/imports.md)
