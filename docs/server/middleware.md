# Provide request values before another step uses them

Suppose a greeting should use the signed-in person's name. One step checks a credential, such as a token, and records
who it belongs to. A later step can then read that identity instead of checking the token again. In this example the
checked identity is called `Actor`.

**Middleware** is code that runs around a request handler. Declaring `provides: [Actor]` says what a middleware
step promises to supply. The callback must still check the credential and set the value for this request.

These examples use the experimental Utils source checkout. From its root, review `mise.toml`, then run `mise trust`,
`mise install`, and `mise run prepare`. Save each named file at that root. The examples use workspace exports;
they do not assume a newly published registry version.

The middleware forms a call stack. On success, authentication supplies `Actor`, the reader uses it, and the handler
returns a greeting. A denial returns before either downstream step. The arrows returning upward mean `next()` has
returned a logical result; they do not mean a streaming response body has finished:

```mermaid
sequenceDiagram
  participant Caller
  participant Auth as Authentication
  participant Read as Read Actor
  participant Handler
  Caller->>Auth: Request
  alt Credential accepted
    Auth->>Read: Set Actor, next()
    Read->>Handler: Read Actor, next()
    Handler-->>Read: Greeting result
    Read-->>Auth: Result returns
    Auth-->>Caller: Response headers and body
  else Credential rejected
    Auth-->>Caller: Declared 401 problem
  end
```

After the caller receives the headers, it must still read or cancel the body. A completion observer reports what
happens to that body. The diagram leaves out compilation and individual checks. The table below shows where the
checks run.

## Follow one greeting through a producer and a consumer

Save `actor-greeting.ts` and run `mise exec -- deno run actor-greeting.ts`. The public `demo-token` is a fixed teaching credential, not a real
authentication scheme. Only the example's local comparison accepts it. A deployed host must verify its own credential and authorization rules.
The first request reaches both middleware steps and the handler; the second is rejected before the actor consumer runs.

`await` waits for an operation's result while allowing other ready JavaScript callbacks to run.
`await using runtime` also registers the service for cleanup when the current block ends, including after an error.
That declaration does not open a network listener. Here, `runtime.fetch()` receives a local `Request` directly:

```ts runnable=actor-greeting.ts
import * as endpoint from '@okikio/server/endpoint';
import * as response from '@okikio/http/response';
import * as problem from '@okikio/http/problem';
import * as service from '@okikio/server/service';
import * as middleware from '@okikio/server/middleware';
import * as schema from '@okikio/schema';

// Name the checked request value that later middleware may read.
const Actor = middleware.context<{ name: string }>()({
  id: 'actor',
  description: 'Verified actor for one request.',
});
const Unauthorized = problem.define({
  id: 'auth.required',
  type: 'https://problems.example.invalid/auth',
  status: 401,
  title: 'Authentication required',
  description: 'No accepted demo credential.',
});
const Authentication = middleware.define({
  id: 'authenticate',
  description: 'Check the demo credential.',
  provides: [Actor],
  problems: [Unauthorized],
});
const Read = middleware.define({
  id: 'read-actor',
  description: 'Use the checked actor.',
  requires: [Actor],
});
const Greeting = response.ok(schema.object({ message: schema.string() }), {
  id: 'greeting',
  description: 'Greeting result.',
});
const Greet = endpoint.get({
  id: 'greet',
  path: '/greeting',
  responses: [Greeting],
});

// Collect the declared routes before attaching their behavior.
const Api = service.define({
  id: 'greetings',
  path: '/',
  endpoints: [Greet],
  middleware: [Authentication, Read],
});

// Bind handlers to the exact definitions above. Matching text IDs alone are
// insufficient.
const implementation = service.handler(Api, {
  endpoints: [
    endpoint.handler(
      Greet,
      () => response.create(Greeting, { message: 'Hello!' }),
    ),
  ],
  middleware: [
    middleware.handler(Authentication, async ({ request, values }, next) => {
      if (request.headers.get('authorization') !== 'Bearer demo-token') {
        return problem.create(Unauthorized);
      }
      values.set(Actor, { name: 'Sam' });
      // next() enters the remaining middleware and handler; awaiting it joins
      // their return path.
      return await next();
    }),
    middleware.handler(Read, async ({ values }, next) => {
      console.log('Actor', values.get(Actor).name);
      // next() enters the remaining middleware and handler; awaiting it joins
      // their return path.
      return await next();
    }),
  ],
});

// Compilation checks the bindings; the live runtime owns request resources.
await using runtime = service.create(service.compile(implementation), {
  host: {},
});
for (
  const headers of [
    new Headers({ authorization: 'Bearer demo-token' }),
    new Headers(),
  ]
) {
  // Exercise a matched request and consume its body.
  const outgoing = await runtime.fetch(
    new Request('http://localhost/greeting', { headers }),
  );
  console.log(
    outgoing.status,
    (await outgoing.json()).title ?? 'Greeting returned',
  );
}
console.log(
  middleware.validate([Read]).valid,
  middleware.validate([Authentication, Read]).valid,
);
```

Expected output:

```text output
Actor Sam
200 Greeting returned
401 Authentication required
false true
```

The final two booleans check the declarations: `Read` alone has no producer; `Authentication` followed by `Read` has one.
The earlier output proves the callbacks actually ran. `Actor` is an identity-keyed slot, not a global variable. Each
request has its own store. Use the exact key object in `provides`, `requires`, `set` and `get`.

```text
valid credential -> Authentication sets Actor -> Read gets Actor -> greeting result
invalid credential -> declared 401 problem; Read and the greeting do not run
```

`middleware.context<{ name: string }>()(...)` first selects the TypeScript type, then creates the key. The annotation
does not validate a credential at runtime. `next()` runs downstream work and returns its eventual result; returning a
problem without calling `next()` stops this request. Code after `await next()` runs on the return path.

## Placement and ordering

A plain middleware definition uses the normal `afterValidation` lane. Special placement is explicit at the composition
site:

```ts
middleware: [
  middleware.beforeValidation(Authentication),
  Read,
];
```

The lane names describe **what they surround**, not what the middleware itself does:

1. `wholeRequest`: surrounds every application stage from raw request guards through the declared handler result. It
   does not imply that a streamed body has finished reaching the client.
2. `beforeValidation`: runs after whole-request setup and before endpoint input parsing/Standard Schema validation. Use
   it for exact raw webhook signatures and other pre-parsing guards.
3. `afterValidation`: the default lane. It receives validated inputs and runs before generic requirement interpretation
   and the operation.
4. `aroundOperation`: the innermost lane immediately around the endpoint handler. Use it for transactions and units of
   work.

```text
incoming Request
│
├─ wholeRequest.before
│  │
│  ├─ beforeValidation.before
│  │  ├─ authentication
│  │  ├─ parse request locations
│  │  ├─ Standard Schema validation
│  │  │
│  │  └─ afterValidation.before        ← default lane
│  │     ├─ requirement families
│  │     │   permission / entitlement / application policy
│  │     │
│  │     └─ aroundOperation.before
│  │        └─ endpoint handler
│  │        aroundOperation.after
│  │     afterValidation.after
│  │  beforeValidation.after
│  wholeRequest.after
│
├─ verify declared result/problem
├─ materialize with the service request state
└─ response-completion observer
   body drained, cancelled, aborted, or errored
```

Authored order is preserved within each lane. If A calls `next()` to run B, A's remaining code waits until B returns.
For two steps, the order is A before, B before, handler, B after, A after. This wrapping behavior is often called
“onion” middleware. These are nested function calls. The host checks body completion separately because the handler
can return a streaming response before the client has received all of it.

## Once-per-request handlers

When the same imported middleware definition is intentionally contributed at several composition layers, wrap its
runtime binding rather than storing state in a framework context or module-global sets:

```ts
const ReadOnce = middleware.once(
  middleware.handler(Read, async ({ values }, next) => {
    console.log('Actor', values.get(Actor).name);
    return await next();
  }),
);
```

This replaces the `Read` binding in the complete program. Include the exact same definition only where the service
composition intends it; `once` is not a global suppression mechanism.


The wrapper tracks the exact `Request` object and middleware definition. If the same middleware appears again for
that request, the wrapper skips its work and still calls `next()`. It runs the work again for a different request.

## Validation and documentation

- `middleware.plan()` normalizes nested middleware input into deterministic lanes.
- `middleware.validate()` detects duplicate IDs, unavailable required context, and conflicting context providers before
  runtime creation.
- `middleware.middlewareCatalog()`, `select()`, and `compose()` provide reusable immutable collections without global
  registration.
- `middleware.document()` produces JSON-safe context, resource, problem, requirement, effect, and resiliency
  inventories.

Definitions snapshot nested contribution arrays, so later mutation of authoring inputs cannot change a compiled graph.
