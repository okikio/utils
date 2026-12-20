# `@okikio/format/csv`

A customer exports contacts from a spreadsheet. One note says “hello, world,” so a simple split on commas turns one cell
into two. `csv` reads the file's quoting and row structure, keeps cells as text, and gives you column names you can use
to look up those cells. This is a file reader, not an automatic contact importer.

| Source content           | Parsed view in the demo                                |
| ------------------------ | ------------------------------------------------------ |
| Header `Company,Email,Note`       | Column keys `company`, `email`, `note`                          |
| Row `"Ada, Inc.",ada@example.com,"hello, world"` | Three cells; quoted commas stay inside Company and Note                    |
| Quotes around the note   | CSV framing; the quotes are not part of the cell value |

The table shows one small text file. It omits encoding, header discovery, source diagnostics and streaming limits, which
matter for larger or less predictable files.

The [public source contracts](./mod.ts) lists parsing options, row shapes and diagnostic codes.

## Read a quoted contact record

Parse a quoted company name and its email column from a local document. The comma belongs to the company name, so record
framing must happen before the application selects fields or validates contact rules.

These examples use the current experimental source checkout, not an assumed registry release. From the `utils`
repository root, review `mise.toml`, run `mise trust`, then `mise install` and `mise run prepare`.
Save the following module as `example.ts` and run `mise exec -- deno run example.ts`.
[Checkout prerequisites](../../../README.md#work-on-the-repository) explain installing Mise.

```ts runnable=example.ts
import * as csv from '@okikio/format/csv';

const source = 'Company,Email,Note\n"Ada, Inc.",ada@example.com,"hello, world"\n';
const options = { headerRow: 1 };
const document = csv.parse(source, options);
// Select by the parsed header key so a changed column order does not select the wrong field.
const email = document.columns.find((column) => column.key === 'email');
if (email === undefined) throw new Error('The contact file needs an Email column.');
console.log(document.columns.map((column) => column.key).join(','));
console.log(document.rows[0]?.values[email.index]);
```

Expected output:

```text output
company,email,note
ada@example.com
```

`parse()` returns `CsvDocument` immediately. Here its rows contain strings and its columns expose normalized keys; it
collects the supplied text in memory and owns no reader to dispose. For streaming input, see
[the complete bounded import](../../../docs/03-composition.md#import-rows-with-bounded-work).

The demo chooses the first row as the header. Its output shows normalized column keys, then the email found by that
key. The Company and Note commas remain inside their quoted cells. Try putting a newline inside the quoted note to keep two lines in one cell. Parsing
leaves the content as text; it does not decide what a contact record must contain.

## Read a contact by column name

Once CSV quoting is handled, the rest is ordinary array and object code. Use the normalized column key to find a cell
instead of assuming every export keeps email at one fixed position. The next export reorders the same three fields;
the lookup still selects the email, while a fixed second-column index would now select the note.
Save it as `contact-preview.ts` and run `mise exec -- deno run contact-preview.ts` from the same checkout.

```ts runnable=contact-preview.ts
import { parse } from '@okikio/format/csv';

// This export moved Email to the first column. Header lookup still finds it.
const source = 'Email,Note,Company\nada@example.com,"hello, world","Ada, Inc."\n';
const document = parse(source, { headerRow: 1 });
const emailColumn = document.columns.find((column) => column.key === 'email');
if (emailColumn === undefined) throw new Error('The contact file needs an Email column.');
const addresses = document.rows.map((row) => row.values[emailColumn.index] ?? '');
console.log(JSON.stringify(addresses));
```

```text output
["ada@example.com"]
```

| Value or call                 | Contract                                           | What it proves                                                                                         |
| ----------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `CsvColumn`                   | `{ index, name, key, normalizedName, rawHeader? }` | Where the field is and how its header was interpreted. `index` is zero-based.                          |
| `CsvRow`                      | `{ row, values: readonly string[], diagnostics }`  | Cell text and its one-based logical source record. Quoted newlines stay inside a cell.                 |
| `parse(text, options?)`       | String → `CsvDocument` immediately                 | Bounded structural parsing. Unrecoverable input throws `CsvParseError` with a machine-readable `code`. |
| `parseStream(body, options?)` | Byte stream → `Promise<CsvStreamDocument>`         | Metadata plus one-shot async rows. Dispose the document to release its reader.                         |

Under the hood, the parser separates three decisions:

1. If you supply bytes, the parser turns them into text. Tell it which character separates cells, or let it check the input.
2. As it reads, the parser remembers whether a quote is open. A comma or line break inside quotes stays in that cell.
3. If you select a header row, the parser gives each column a distinct key. It returns the remaining cells as text and
   reports problems it can recover from alongside the rows.

Keeping structure separate from meaning preserves phone numbers, leading zeroes and formula-like text instead of
guessing their types. Your importer still validates email addresses and decides whether warnings should stop the import.
The preview keeps every row in memory. For a large file, read one row at a time with `parseStream()`.

A **stream** makes the next piece available as it is read instead of first collecting the whole file. A source chunk is
only a delivery fragment: it may split a quoted cell or a line ending. The parser carries that unfinished record into the
next chunk. Its row consumer sees logical records, not arbitrary network fragments.

Read this flow from left to right. Byte decoding, CSV quoting and application validation answer different questions;
one successful step does not prove that the next step will accept the value.

```mermaid
flowchart LR
    Bytes[Supplied byte chunks] --> Decode[Decode text]
    Decode --> Frame[Carry quote state across chunks]
    Frame --> Row[Complete row of text cells]
    Row --> Validate[Application field checks]
    Validate --> Save[Application save]
```

The diagram omits discovery and errors. A malformed CSV record can stop parsing; a valid record can still contain an
invalid email address. “Streaming” also does not mean unlimited input: choose byte and row limits, and do not collect
all returned rows if the goal is bounded memory.

## Own a streaming import

Pass `signal` to `parseStream()` so you can stop it while it looks for the format or reads rows. If you already
cancelled the signal, the parser does not open a reader. If you know the encoding and the character that separates
cells, set `encoding` and `delimiter`. The parser then reads only enough to check for a byte-order mark before it
looks for the header. If an incoming chunk would exceed the byte limit, the parser rejects it before keeping it.

Use `await using document = await parseStream(...)` or call `document[Symbol.asyncDispose]()` when you finish.
Closing the document releases the reader's lock promptly and asks the source to stop. The source may take longer
to stop. Await `document.cleanup` for its result, or pass `onCleanup(completion)` if you also need that result when
format detection fails before returning a document. A later cleanup failure appears as `{ status: 'failed', error }`
in the result from `@okikio/streams/reader`.

Whether you read the whole input at once or stream it, the parser uses the same rules for column names, cell
contents, row width, and reported problems.

## Carry rows into a bounded import

- Use [Schema](../../schema/README.md) to validate each imported row's business meaning after CSV has read its text. A
  successfully parsed file can still contain an invalid email address or missing required field.
- Use [Concurrency](../../scheduler/concurrency/README.md) for bounded per-row work in a large import. The
  [complete import walkthrough](../../../docs/03-composition.md#import-rows-with-bounded-work) shows the reader,
  validation and work ownership together.

## Choose adjacent capabilities

You decide which columns your application uses, which values are valid, and where to save the accepted rows. If each
row needs a lookup, use Concurrency to limit how many lookups run at once. Use Streams when you need to read or group
pieces of the input as they arrive.

The [package choice map](../README.md#choose-an-entry-point) lists the other public entries and when to use them.

## Read further

The [numbered guide](https://github.com/okikio/utils/blob/main/docs/format/csv.md) explains the model, manual alternatives, and
composition.

Use `@okikio/format/csv/std` when you want the Deno Standard Library API and its options directly.
