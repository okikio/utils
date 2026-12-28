---
name: use-utils-server
description: Build Fetch APIs with shared endpoint contracts and request validation. Use when integrating or debugging @okikio/server in TypeScript.
---

# @okikio/server

Use an HTTP route for a small handler. Choose an endpoint definition when clients and OpenAPI need the same contract. Cap request bytes before parsing and validate before writing.

Install with `npm install @okikio/http @okikio/server`
or `deno add jsr:@okikio/http jsr:@okikio/server`.

## Handle a single route

One route can return a Response directly. For declared endpoints, call `service.open(Api, save)`
with the endpoint handlers. When the host supplies resources or middleware, use
`service.handler`, `service.compile` and `service.create`.

```ts
import * as http from '@okikio/server/http';
import { parseJson } from '@okikio/http/request';

const route = http.route('POST', '/preview', async (request) => {
  const input = await parseJson(request, { maximumBodyBytes: 1024 });
  return Response.json(input);
});
```

## Run the example

- [Accept a JSON note through a Fetch endpoint](../accept-json-notes/SKILL.md)

## Look up an API

[Routing and paths](references/http/routing.md) · [Definitions and composition](references/endpoint/definitions.md) · [All imports](references/imports.md)
