---
name: use-utils-env
description: Parse and validate environment variables into typed application settings. Use when integrating or debugging @okikio/env in TypeScript.
---

# @okikio/env

Define each field once. Merge sources in priority order and parse once at startup. Pass the resulting object to the server. Never log a raw secret when reporting invalid input.

Install with `npm install @okikio/env`
or `deno add jsr:@okikio/env`.

## Read service settings

Pass an ordinary record straight to `Service.parseSync`. Use `merge` when an override should win
over a deployment value. Read the merged result through the same definition.

```ts
import { merge } from '@okikio/env';

const source = merge(deployment, testOverride);
const config = Service.parseSync(source);
```

## Run the example

- [Validate startup settings before opening a port](../validate-service-config/SKILL.md)

## Look up an API

[Sources and variable definitions](references/variables.md) · [Configuration contracts](references/contracts.md) · [All imports](references/imports.md)
