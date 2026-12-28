# `@okikio/server/service`

Imagine declaring that `POST /notes` takes a title, but forgetting to connect the function that saves it. The
description alone cannot answer a request. A service joins the route description, the function that answers it, and
the live resources the function needs. The service compiler checks those links before you send the first request.

```text
Endpoint and response descriptions -> service.define
Endpoint handlers -> service.open -> Fetch runtime
Request -> validate input -> run handler -> validate result -> Response
Runtime disposal -> finish owned resource cleanup
```

Use `service.open` when the endpoints only need their handlers. It checks the bindings
and returns a runtime with a `fetch` method. Your application decides how to listen for requests.

## Save a note and reject an invalid title

The service owns its request lifetimes and resource cleanup. The imported utilities supply their time and disposal
implementations locally; the application does not need to install global polyfills.

After the [checkout setup](../../../README.md#work-on-the-repository), run `mise run prepare` from the root.
Save the next complete TypeScript block as
`example.ts` at that root, then run `mise exec -- deno run example.ts`.

```ts runnable
import * as endpoint from '@okikio/server/endpoint';
import * as response from '@okikio/http/response';
import * as service from '@okikio/server/service';
import * as schema from '@okikio/schema';

const Saved = response.ok(schema.object({ title: schema.string() }), {
  id: 'note.saved',
  description: 'Saved note title.',
});
const Save = endpoint.post({
  id: 'note.save',
  path: '/notes',
  json: schema.object({ title: schema.string({ minLength: 1 }) }),
  responses: [Saved],
});
const Api = service.define({ id: 'notes', path: '/', endpoints: [Save] });
// This demo storage belongs to the process. The service contract does not make
// it durable.
const notes: string[] = [];
const save = endpoint.handler(Save, ({ input }) => {
  // Transport validation checked the schema; trimming here is the
  // application's normalization rule.
  const title = input.json.title.trim();
  notes.push(title);
  return response.create(Saved, { title });
});
await using runtime = service.open(Api, save);
for (const title of [' First note ', 42]) {
  const outgoing = await runtime.fetch(
    new Request('https://service.invalid/notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title }),
    }),
  );
  const body = await outgoing.json();
  console.log(outgoing.status, body.title);
}
console.log(notes.length);
```

Expected output:

```text output
200 First note
400 Invalid request
1
```

The first request saves a trimmed title in the local array and returns its checked JSON representation. The numeric
title receives `400 Invalid request` before the handler runs, so only one note is stored. `input.json.title` is inferred
as a string; the handler needs no assertion or cast. The response schema also checks the success body.

The local array makes the example reproducible and is not persistent storage: its notes disappear when the process ends.
A deployed application supplies its chosen storage as a declared resource. `await using` disposes this runtime when the
scope ends; no listener or network connection is opened.

Keep `Saved`, `Save` and `Api` with the API description. Bind `Save` to the function that writes
the note with `endpoint.handler`. Pass that handler to `service.open` at startup.

For middleware or resources, call `service.handler(Api, bindings)` to supply them alongside the
endpoints. Pass the result to `service.compile` to check the bindings and inspect the routes.
Then use `service.create(compiled, { host })`. Your application closes any clients it lends
through `host`. The runtime closes the resources it creates.

For a single native `Request -> Response` function, [HTTP](../http/README.md) avoids these declaration stages entirely.

## Choose adjacent capabilities

Use Service to compile endpoint bindings, resources, requirements, and request lanes before traffic begins. Gateway
forwards that service elsewhere; Runtime supplies host capabilities. The application still owns listener startup and
shutdown.

The [package choice map](../README.md#choose-an-entry-point) lists the other public entries and when to use them.

## Read further

Continue in the [numbered guide](https://github.com/okikio/utils/blob/main/docs/server/service.md) for composition,
ownership, and failure behavior.
