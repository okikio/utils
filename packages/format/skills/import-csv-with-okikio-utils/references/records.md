# Import CSV records

```ts runnable
import * as csv from '@okikio/format/csv';

const input = `id,amount,note
inv-42,1250,"paid, verified"
`;
const document = csv.parse(input, { headerRow: 1 });
console.log(JSON.stringify(document.rows[0]?.values));
```

```text output
["inv-42","1250","paid, verified"]
```

The amount is still the string `"1250"`. Validate the application amount separately and keep the input row
number for any error. Read the installed Format README for CSV streaming, delimiter, encoding and writing options.
