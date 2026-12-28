---
name: accept-json-notes
description: Accept bounded JSON in a Fetch endpoint with @okikio/server. Start with a Request and return a Response.
---

# Accept a JSON note through a Fetch endpoint

Start with a Request and return a Response. Parse the transport before saving the note. Add an
endpoint definition when the handler, clients and OpenAPI need to share a contract.

[Package guide](../use-utils-server/SKILL.md) · [Public imports](../use-utils-server/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/http @okikio/server`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/http jsr:@okikio/server
deno check main.ts
deno run main.ts
```

## Accept bounded JSON in a Fetch endpoint

```ts runnable
import * as http from '@okikio/server/http';
import { parseJson, RequestTransportError } from '@okikio/http/request';

const notes: string[] = [];
const app = http.create({
  routes: [http.route('POST', '/notes', async (request) => {
    // Bound transport parsing before checking the application's title field.
    const value = await parseJson(request, { maximumBodyBytes: 1024 });
    if (
      value === null || typeof value !== 'object' || !('title' in value) ||
      typeof value.title !== 'string'
    ) {
      return Response.json({ error: 'Supply a text title.' }, { status: 400 });
    }
    const title = value.title.trim();
    if (title === '') {
      return Response.json({ error: 'Supply a nonblank title.' }, {
        status: 400,
      });
    }
    notes.push(title);
    return Response.json({ title });
  })],
  middleware: [http.catchErrors(), async (request, next) => {
    try {
      return await next(request);
    } catch (error) {
      // Map known request-format failures here. Unexpected exceptions reach the
      // outer catchErrors middleware.
      if (!(error instanceof RequestTransportError)) throw error;
      const code = error.issues[0]?.code;
      return Response.json({ error: 'Request format rejected.' }, {
        status: code === 'body-too-large'
          ? 413
          : code === 'unsupported-content-type'
          ? 415
          : 400,
      });
    }
  }],
});
// Call the Fetch application directly. A deployment host can mount the same app
// on a real listener.
const outgoing = await app.fetch(
  new Request('http://localhost/notes', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'First note' }),
  }),
);
console.log(outgoing.status, await outgoing.text());
```

Expected output

```text output
200 {"title":"First note"}
```

## Integrate and deploy

In `notes.ts`, declare the create route and validate the body before writing. Compose middleware around
it in `app.ts`. Keep the listener in `main.ts` so tests can send Requests directly to `app.fetch`.

To serve on Deno, append `Deno.serve((request) => app.fetch(request))` and run `deno run --allow-net
main.ts`. Replace the demo array with persistent storage before adding replicas. Send malformed JSON and
confirm the row count is unchanged.

## Check the behavior

Send a malformed body and an empty title. Verify both responses and that neither saves a note. Keep
unexpected storage failures distinct from invalid input.
