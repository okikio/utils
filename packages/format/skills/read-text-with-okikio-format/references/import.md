# Read a split JSONL upload

An upload can split a JSON record in the middle of its text. The JSONL reader
joins partial lines before parsing. Schema checks each value before it can
enter the application's import queue.

```ts runnable
import { parse } from '@okikio/format/jsonl';
import * as schema from '@okikio/schema';

const Invoice = schema.object({ id: schema.string({ minLength: 1 }) });
const text = new ReadableStream<string>({
  start(controller) {
    controller.enqueue('{"id":"inv-');
    controller.enqueue('42"}\n');
    controller.close();
  },
});
for await (const value of parse(text)) {
  console.log(Invoice.parse(value).id);
}
```

```text output
inv-42
```

For a request body, pipe its bytes through `new TextDecoderStream()` first.
Use an existing Zod or Valibot schema if it already owns the application
contract. Validation must succeed before the application writes the record.
