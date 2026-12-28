---
name: import-csv-with-okikio-utils
description: Read, validate, and export CSV with @okikio/format/csv. Use when importing financial records, checking headers, handling quoted cells, reading streamed files, or exporting data for spreadsheets.
---

# Import CSV records

1. Find the source size and expected headers. For bounded text, use `csv.parse()`. For bytes with unknown encoding,
   inspect the byte-oriented entry points. For a stream, use the streaming entry point and stop when the consumer is done.
2. Select a header policy and check the actual row shape. A CSV cell is text. Parse money or dates under a separate
   application schema after reading the row.
3. Keep record numbers with validation failures. Decide whether to reject the import or retain valid records with
   a report of rejected rows before writing anything to storage.
4. Test a quoted comma, an empty cell, and an invalid amount. Apply the package's spreadsheet cell policy when the
   exported text will be opened in a spreadsheet.

Open the [handle quoted csv records example](references/records.md) before choosing a call site. Use public imports from the project's
installed version and run its type check and tests.

Install with `npm install @okikio/format` or `deno add jsr:@okikio/format`. [Package guide](../use-utils-format/SKILL.md) · [Public imports](../use-utils-format/references/imports.md)
