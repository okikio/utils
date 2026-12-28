---
name: validate-service-config
description: Reject invalid settings before opening a port with @okikio/env. Define the accepted variables and conversions once.
---

# Validate startup settings before opening a port

Define the accepted variables and conversions once. Merge explicit sources in the intended
precedence order. Parse at startup and pass typed settings to the service.

[Package guide](../use-utils-env/SKILL.md) · [Public imports](../use-utils-env/references/imports.md)

## Install and run

For an npm project, run `npm install @okikio/env @okikio/schema`.
For JSR, use the Deno commands below.

In a Deno 2 project, save the TypeScript below as `main.ts`. Run from that directory.

```sh
deno add jsr:@okikio/env jsr:@okikio/schema
deno check main.ts
deno run main.ts
```

## Reject invalid settings before opening a port

```ts runnable
import { define, merge, record, variable } from '@okikio/env';
import * as schema from '@okikio/schema';
import { coerce } from '@okikio/schema';

const Service = define({
  HOST: variable(schema.defaults(schema.string(), () => 'localhost'), {
    description: 'Address on which the service listens.',
  }),
  PORT: variable(
    schema.defaults(
      coerce.number({ integer: true, minimum: 1, maximum: 65535 }),
      () => 8787,
    ),
    { description: 'Port on which the service listens.' },
  ),
});

const deployment = record({ HOST: '127.0.0.1', PORT: '8787' });
const testOverride = record({ PORT: '4321' });
// Lowest precedence first; an absent field falls through to an earlier source.
const source = merge(deployment, testOverride);

// Convert selected strings before any startup resource is acquired.
const config = Service.parseSync(source);
console.log(`http://${config.HOST}:${config.PORT}`);
```

Expected output

```text output
http://127.0.0.1:4321
```

## Integrate and deploy

Declare `Service` in `config.ts`. Assemble sources and call `Service.parseSync` once in `main.ts` before
binding a port. Pass the parsed config to the server. Keep `testOverride` in the test fixture.

Inject HOST and PORT at launch and read them in the executable. On Deno, grant only
`--allow-env=HOST,PORT` for that read. Roll out with a valid port, then check an invalid value fails
startup without printing secrets.

## Check the behavior

Override the port with invalid text and verify startup stops. Use the async parser for async schemas
and keep raw secrets out of diagnostics.
