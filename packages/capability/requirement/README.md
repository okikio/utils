# `@okikio/capability/requirement`

An upload has a byte limit. An export needs an account feature. Give each rule a name with
`requirement.define`, supply its decision with `requirement.handler` and wait for
`requirement.check` before doing the work.

The definition can travel with a job. The account lookup or byte count belongs to the request
that runs it. An HTTP endpoint and a worker can use the same definition with different checks.

## Check an application's upload rule

Context supplies its own clock and cleanup support. Importing this utility does not require changing runtime globals.

After the [checkout setup](../../../README.md#work-on-the-repository), run `mise run prepare` from the root.
Save the next complete TypeScript block as
`example.ts` at that root, then run `mise exec -- deno run example.ts`.

Use `requirement.handler` for one rule. Its callback must return `true` to
continue. A false result raises `RequirementDeniedError`. A thrown error
still reaches the caller. A different rule, even in the same family, needs
its own handler. Duplicate bindings fail during setup.

Use a family interpreter when a provider checks several rules in one request
or attaches a view to the context.

```ts runnable
import * as context from '@okikio/context';
import * as requirement from '@okikio/capability/requirement';

// The rule and request data exist before runtime enforcement.
const Size = Object.freeze({
  kind: 'upload-rule',
  id: 'upload.maximum-bytes',
  maximum: 1024,
});
const NeedsSmallUpload = requirement.define({
  family: 'upload',
  action: 'require',
  definition: Size,
});
const bytes = new Uint8Array([1, 2, 3]);

const withinLimit = requirement.handler(
  NeedsSmallUpload,
  (_ctx, rule) => bytes.byteLength <= rule.definition.maximum,
);
const requirements = requirement.handlers(withinLimit);

await using owner = context.create({ id: 'upload' });
const ctx = requirement.scope(owner, requirements);
await ctx.check(NeedsSmallUpload);
console.log(`Upload accepted: ${bytes.byteLength} bytes`);
```

Expected output:

```text output
Upload accepted: 3 bytes
```

The three-byte input passes. Try `new Uint8Array(1025)` to see the check reject before the
success message. The example never writes a file.

## Check only the rules the operation needs

Start with `const reader = requirement.add(owner, read)`. Add a check to a new
view with `const editor = requirement.add(reader, write)`. The reader still
cannot check Write. An existing family interpreter cannot be silently replaced.

Pass multiple handlers together to `requirement.handlers(read, write)`. Reuse the returned
options with `requirement.scope(owner, requirements)` or `capability.scope(owner, { requirements })`.
For a read, call `await ctx.check(Read)`. For an operation that needs both rules,
call `await ctx.check([Read, Write])`. No decision carries over to the next call.

Import the same declaration wherever you need it. A new target object with an identical ID
does not inherit the original handler. If you get `UnsupportedRequirementError`, check the
import and the handlers supplied for that request.

## Check a whole family in one call

A family groups related rules, such as all the permissions needed for a report. When a provider
can evaluate a whole family at once, give `requirement.scope` an `interpreters` object keyed by
family. The provider's `apply(ctx, requirements)` receives one batch. It must throw to stop the
operation. Returning `false` only denies access in a single rule's `handler` callback.

Use [Entitlement](../../authz/entitlement/README.md) for a product feature and
[Permission](../../authz/README.md) to check access to a specific record. The
[resource](../resource/README.md) still owns creation and cleanup.

## Preserve or replace an interpreter set

`scope(ctx)` preserves an existing requirement view. `scope(ctx, { interpreters })` explicitly replaces its interpreter
set, with unknown families rejecting unless the new options say otherwise. Capability's
[`scope`](../README.md#save-a-note-with-explicit-dependencies) reuses that same rule when adding resource and effect
capabilities. Neither scope construction nor static inspection activates a requirement. Call `requirement.check` when work reaches the protected step.

## Choose adjacent capabilities

Use this for declarative requirements and an explicit interpreter. Authz supplies permission and feature vocabulary;
Resource supplies live dependencies. A requirement declaration alone enforces no policy.

The [package choice map](../README.md#choose-an-entry-point) lists the other public entries and when to use them.

## Read further

The [numbered guide](https://github.com/okikio/utils/blob/main/docs/capability/requirement.md) explains the model,
manual alternatives, and composition.
