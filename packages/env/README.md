# `@okikio/env`

Your service reads its port from configuration. The value arrives as text, but the listener needs a number, and an
invalid value should be caught before the service starts. `env` keeps the allowed fields, defaults and secret labels in
one definition, then parses the source you explicitly choose.

## Install

Use native JSR imports in Deno or use the JSR CLI in an npm-compatible project. If you install from npm directly,
configure the [JSR compatibility registry](https://github.com/okikio/utils/blob/main/docs/maintenance/02-packaging.md#npm-registry-setup)
for packages that depend on other JSR libraries.

```sh
deno add jsr:@okikio/env    # Deno
npx jsr add @okikio/env     # JSR in an npm-compatible project
npm install @okikio/env     # npm registry
```

Import the package as `@okikio/env` after installing it. Select an adapter that your runtime provides when an
example uses host-specific APIs. [Run an example in your own project](https://github.com/okikio/utils/blob/main/docs/05-runtime.md#run-a-portable-example-in-your-own-project).

![An environment rule converts port text to a checked value or reports a diagnostic](./diagram.png)

[Editable diagram source](./diagram.mmd). The diagram shows startup configuration checking. The valid branch returns
values for your application to use; it does not open a listener. It omits merging several sources and handling secrets.

The [public source contracts](./mod.ts) include field metadata, source and definition contracts.

An environment variable is a named value supplied when a program starts, usually as text. A **source** answers where a
value comes from, such as a supplied object or the host environment. A **definition** says which values are allowed.
Separating them lets a test supply `PORT` without changing the machine, while production uses the same validation rule.
Parsing configuration does not start the configured service.

## Convert port text into a checked startup value

Pass an ordinary record straight to `Service.parseSync`. Use `merge` when an override should win
over a deployment value. Read the merged result through the same definition.

Supply port text explicitly and parse it before service startup. The definition owns the conversion and allowed range;
the application retains the choice of configuration source and when to open its listener.

After installing the package, save this example as `example.ts` and run `deno run example.ts`.
For the JSR installation, also run `deno add jsr:@okikio/schema`.

```ts runnable
import * as env from '@okikio/env';
import * as schema from '@okikio/schema';
import { coerce } from '@okikio/schema';

// Define validation once. Parsing reads only the explicit source supplied below.
const Service = env.define({
  PORT: env.variable(
    schema.defaults(
      coerce.number({ integer: true, minimum: 1, maximum: 65535 }),
      () => 8787,
    ),
    { description: 'TCP port used by the service.' },
  ),
});

// The source contains text; the schema converts and checks it before
// application use.
const values = Service.parseSync({ PORT: '4321' });
console.log('Listen on port', values.PORT);
```

Expected output:

```text output
Listen on port 4321
```

The description explains the setting to a person through manifests and generated configuration examples. It does not
set the port. The schema owns that rule, including the default, so test and deployment sources use the same validation.
`define` accepts the fields once; the returned definition can parse many different sources without another setup step.

`example(definition)` formats the authored metadata as a human-editable `.env.example`. It does not read deployed
values or quote dotenv syntax. Supply keys and one-line examples that your dotenv reader accepts. Secret fields
always render `<secret>`; supply the actual values through a configuration source outside the template.

`parseSync()` returns the inferred configuration object immediately: here `{ PORT: number }` with PORT `4321`. Invalid
fields throw validation diagnostics before host startup. The record source reads only supplied values, so this example
needs no environment permission and opens no listener.

The demo supplies `{ PORT: '4321' }` without reading your machine's environment. Parsing turns the text into a number
you can pass to a listener. Try an empty record to use the declared default `8787`. A port outside the declared range
fails validation.

## Apply a test override to normal startup configuration

A source is just an object with `get(name)`. Use supplied records first so precedence is visible without access to the
machine's environment. The resulting configuration is a normal object you can pass to existing code.

Save this complete variation as `startup-config.ts` and run `mise exec -- deno run startup-config.ts` after the same checkout setup.

```ts runnable=startup-config.ts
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

```text output
http://127.0.0.1:4321
```

| Part                | Contract                                                                  | Responsibility                                                                                      |
| ------------------- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Source              | `get(key: string): string \| undefined`                                   | Supplies raw text; an absent value can use a default.                                               |
| `record(values)`    | String/undefined map → source snapshot                                    | Captures your supplied values without reading ambient state.                                        |
| `merge(...sources)` | Sources → source                                                          | Reads from last to first; `undefined` falls through, while an empty string overrides.               |
| Definition          | `parse(source): Promise<typed values>`; `parseSync(source): typed values` | Runs declared validators. Invalid fields throw `EnvironmentError`; async validators need `parse()`. |

Under the hood, the definition retains its named fields and metadata. Parsing asks the selected source for each field,
passes the raw value to that field's validator and collects issues before returning values. The record source snapshots
into a `Map`, so names such as `__proto__` remain ordinary keys.

The split is deliberate: a reusable library can describe its settings without reading your environment at import time.
The executable decides when to parse and which overrides apply. Mark credentials with `secret()` for redacted package
diagnostics; your code still receives the actual credential and must control where it is logged.

When a secret is absent, parsing keeps the validator's authored message, such as `TOKEN is required.` A supplied
secret still has its validator message and path redacted. An empty string counts as a supplied value. This lets an
operator identify missing configuration without exposing a rejected credential.

## Check settings before starting a server or client

- Parse the listener configuration before starting a [Server](https://github.com/okikio/utils/blob/main/packages/server/README.md). The executable chooses the source
  and startup time; reusable packages can export definitions without reading ambient state.
- Combine [Resource](https://github.com/okikio/utils/blob/main/packages/capability/resource/README.md) requirements with environment definitions when a database or API
  client needs credentials. Mark secret fields explicitly and let the provider own its live connection.

## Validate settings before starting clients

A service port, a worker concurrency limit, and a CLI credential all start as external text. Declare their validation
and choose the source at startup.

Use the Standard Schema entry when validator interoperability matters; choose a validator-specific adapter only when its
authoring behavior is needed.

Validate before opening clients or listeners. Mark secrets through the environment contract and keep actual credential
values out of documentation, telemetry, and committed fixtures.

## Let an operator leave out a part

Suppose your service can send email, but it also works without it. Email needs two settings: the address of the mail
service and its key. There are three possible situations, and each one needs a different result:

| The operator filled in | What should happen |
| --- | --- |
| Neither | The service starts, and does not send email |
| Both | The service starts, and sends email |
| Only the address | The service stops, and says that the key is missing |

`optional()` gives you these three results. `group()` reads several parts at once, so the operator sees all problems
after one start.

```ts runnable=parts.ts
import * as env from '@okikio/env';
import * as schema from '@okikio/schema';

const text = schema.string({ minLength: 1 });

const Database = env.define({
  DATABASE_URL: env.secret(text, {
    description:
      'Address of the PostgreSQL database, with its user and password.',
  }),
});
const Mail = env.define({
  MAIL_URL: env.variable(text, {
    description:
      'Address of the mail service. Leave it empty to run without email.',
    example: 'https://mail.example.com',
  }),
  MAIL_KEY: env.secret(text, {
    description: 'Key from the settings page of the mail service.',
  }),
});

const Settings = env.group({ database: Database, mail: env.optional(Mail) });

// Nobody set up email, so `mail` is undefined and the service runs without it.
const local = Settings.parseSync({ DATABASE_URL: 'postgres://localhost/app' });
console.log(local.mail === undefined ? 'Email is off' : 'Email is on');

// Somebody started to set it up, and forgot the key.
const result = Settings.safeParseSync({
  DATABASE_URL: 'postgres://localhost/app',
  MAIL_URL: 'https://mail.example.com',
});
if (!result.success) {
  for (const issue of result.issues) console.log(issue.key, issue.source);
}
```

```text output
Email is off
MAIL_KEY missing
```

The message of that issue also names the variable that made it necessary: "It is needed because MAIL_URL has a value."

### Tell the operator what to do

A validator only knows the value. For a missing one it says "Expected a string.", which does not help somebody who
installs your service for the first time. Your definition knows more. `help()` prints each problem with the description
and the example of its variable. `requirement()` adds why this service needs it:

```ts
const SendMail = env.requirement('mail.send', Mail, {
  MAIL_KEY: 'The mail service refuses messages without it.',
});

if (!result.success) {
  console.error(env.help(Settings, result.issues, [SendMail]));
}
```

```text
MAIL_KEY has no value. It is needed because MAIL_URL has a value.
  Key from the settings page of the mail service.
  The mail service refuses messages without it.
```

`help()` never prints a value that somebody supplied.

Some deployment tools always pass a default, such as `SEARCH_USER=app`. That default would switch the part on. Name the
variable that decides instead: `env.optional(Search, { when: 'SEARCH_URL' })`.

A resource takes a flat object with the checked values. Pass it the settings of its own part, such as `settings.database`.

## Choose an entry point

Use the table to find a focused import for the job you need. Contract links open the exact public source, including its
options and types.

| Import                 | Use it to                                                                | Exact contract            |
| ---------------------- | ------------------------------------------------------------------------ | ------------------------- |
| `@okikio/env/resolve` | Resolve explicit named sources and inspect key-only provenance. | [Contract](./resolve.ts) |
| `@okikio/env`          | Use the package entry shown in the complete examples above.              | [Contract](./mod.ts)      |
| `@okikio/env/standard` | Define and read environment fields using Standard Schema validators.     | [Contract](./standard.ts) |
| `@okikio/env/valibot`  | Use the Valibot-specific environment authoring adapter.                  | [Contract](./valibot.ts)  |
| `@okikio/env/zod`      | Use the Zod-specific environment authoring adapter.                      | [Contract](./zod.ts)      |
| `@okikio/env/types`    | Import public types for this capability; this entry does not start work. | [Contract](./types.ts)    |

## Resolve once and retain key-only provenance

Supply explicit named records so both the selected port and its origin can be inspected without reading your machine's environment. This standalone variation continues the same port definition. The limits bound keys and sources that resolution may inspect; they do not make a foreign validator interruptible.

Save this complete variation as `port-provenance.ts` and run `mise exec -- deno run port-provenance.ts` after the same checkout setup.

```ts runnable=port-provenance.ts
import * as env from '@okikio/env';
import * as schema from '@okikio/schema';
import { coerce } from '@okikio/schema';
import { inspect, resolve } from '@okikio/env/resolve';

// Define validation once. Parsing reads only the explicit source supplied below.
const Service = env.define({
  PORT: env.variable(
    coerce.number({ integer: true, minimum: 1, maximum: 65535 }),
    {
      description: 'TCP port used by the service.',
    },
  ),
});
const sources = [
  { name: 'deployment', source: { PORT: '8787' } },
  { name: 'test', source: { PORT: '4321', PORRT: '9000' } },
];
const limits = { maximumKeys: 4, maximumSources: 2 };
const resolved = await resolve(Service, sources, limits);
console.log(resolved.values.PORT, resolved.provenance[0]?.source);
const report = await inspect(Service, sources, {
  ...limits,
  unknownKeys: 'reject',
});
console.log(report.valid, JSON.stringify(report.unknown));
```

```text output
4321 test
false ["PORRT"]
```

The later source supplies `PORT`. The report also names the misspelled key without printing its value. Use `resolve`
to check the settings you declared. Use `inspect` if you also want to reject names you did not declare. Correct
`PORRT` before starting the listener. Neither function starts it for you. The source report (called provenance)
contains no setting values. Keep credentials out of any logs that include the settings themselves.

Import `resolve` and `inspect` from `@okikio/env/resolve`. Supply named sources in lowest-to-highest precedence order
and explicit `{ maximumKeys, maximumSources }`. Each declared key is read once per source. Undefined allows a lower
source to win; blank strings remain concrete inputs for the validator's existing blank/default policy. Resolved values
may contain secrets; provenance contains only keys, source names/indexes, shadowed indexes and deprecation metadata.
Source names must be safe labels.

A missing raw value is marked `selected: 'schema'`; the utility does not guess whether an opaque schema applied a
default or coercion. A read failure throws `EnvironmentSourceError` with key/source index and no possibly secret-bearing
cause. It is distinct from missing configuration.

`inspect(..., { maximumKeys, maximumSources, unknownKeys: 'report' | 'reject' })` returns validation categories and
key-only diagnostics without values or vendor messages. Get-only sources need explicit `keys` inventories for complete
unknown-key detection. Report mode marks incomplete inventory; reject mode refuses an incomplete inventory. Existing
Zod/Valibot/Standard Schema definitions retain their normal parsing owner.

## Measure parsing and source resolution

The benchmarks measure how long it takes to check fields and to read values from two sources while keeping track
of where each value came from. Direct Zod parsing is the comparison. It checks values without tracking their
source or reporting source-specific problems.

From the repository root, run the package's tests before you collect timings:

```sh
deno task --cwd=packages/env test
deno task --cwd=packages/env bench
```

These commands use package-owned fixtures and development dependencies. The
[benchmark protocol](https://github.com/okikio/utils/blob/main/docs/benchmarks/01-running.md#choose-a-comparison-that-answers-the-question) explains fair
comparisons, raw report collection and the limits of local measurements.

## Read further

The [Env guide](https://github.com/okikio/utils/blob/main/docs/packages/env.md) explains the model, manual alternatives, and
composition.
