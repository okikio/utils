# Install a Utils skill

Choose [the umbrella skill](../packages/utils/skills/use-utils-packages/SKILL.md) for a project
that imports from `@okikio/utils`. For a focused dependency, open the package overview below.
Choose a task for a runnable example, expected output, file layout and deployment checks.
If you only need a signature, follow an API link in the overview. Open `references/imports.md`
for the complete subpath index. A link to a full declaration includes field details and overloads.
Start with the example in a scratch project. When adapting it, move the resource setup into your executable
and keep the tested operation accessible without launching a server. Check the installed version's export map
if a published package predates the example.

- [activity](../packages/activity/skills/use-utils-activity/SKILL.md) — [Save a title through a checked job](../packages/activity/skills/invoke-checked-jobs/SKILL.md)
- [authz](../packages/authz/skills/use-utils-authz/SKILL.md) — [Check access before reading a photo](../packages/authz/skills/guard-photo-access/SKILL.md)
- [capability](../packages/capability/skills/use-utils-capability/SKILL.md) — [Supply a store and announce a completed write](../packages/capability/skills/authorize-note-writes/SKILL.md)
- [collection](../packages/collection/skills/use-utils-collection/SKILL.md) — [Apply a settings change without mutating the original](../packages/collection/skills/patch-settings/SKILL.md)
- [context](../packages/context/skills/use-utils-context/SKILL.md) — [Give a download one deadline](../packages/context/skills/limit-download-time/SKILL.md)
- [dispose](../packages/dispose/skills/use-utils-dispose/SKILL.md) — [Close temporary resources after a failed conversion](../packages/dispose/skills/clean-up-conversions/SKILL.md)
- [duration](../packages/duration/skills/use-utils-duration/SKILL.md) — [Convert a retry budget to milliseconds](../packages/duration/skills/convert-retry-budgets/SKILL.md)
- [env](../packages/env/skills/use-utils-env/SKILL.md) — [Validate startup settings before opening a port](../packages/env/skills/validate-service-config/SKILL.md)
- [format](../packages/format/skills/use-utils-format/SKILL.md) — [Read a quoted CSV field by header](../packages/format/skills/read-csv-by-header/SKILL.md)
- [hash](../packages/hash/skills/use-utils-hash/SKILL.md) — [Recognize an imported file across attempts](../packages/hash/skills/identify-imports/SKILL.md)
- [hono](../packages/hono/skills/use-utils-hono/SKILL.md) — [Apply shared HTTP policy to a Hono route](../packages/hono/skills/wrap-hono-routes/SKILL.md)
- [http](../packages/http/skills/use-utils-http/SKILL.md) — [Keep repeated search filters in a Fetch handler](../packages/http/skills/preserve-search-filters/SKILL.md)
- [input](../packages/input/skills/use-utils-input/SKILL.md) — [Turn a repeated form field into typed data](../packages/input/skills/validate-form-fields/SKILL.md)
- [pool](../packages/pool/skills/use-utils-pool/SKILL.md) — [Reuse a session across requests](../packages/pool/skills/reuse-request-sessions/SKILL.md)
- [query](../packages/query/skills/use-utils-query/SKILL.md) — [Filter observations without losing missing values](../packages/query/skills/filter-missing-values/SKILL.md)
- [result](../packages/result/skills/use-utils-result/SKILL.md) — [Return a validation failure to the caller](../packages/result/skills/return-validation-failures/SKILL.md)
- [runtime](../packages/runtime/skills/use-utils-runtime/SKILL.md) — [Check a browser worker reply before sending it](../packages/runtime/skills/check-worker-replies/SKILL.md)
- [scheduler](../packages/scheduler/skills/use-utils-scheduler/SKILL.md) — [Claim and complete one queued item](../packages/scheduler/skills/claim-queue-work/SKILL.md)
- [schema](../packages/schema/skills/use-utils-schema/SKILL.md) — [Decode a stored timestamp and write it back](../packages/schema/skills/round-trip-timestamps/SKILL.md)
- [server](../packages/server/skills/use-utils-server/SKILL.md) — [Accept a JSON note through a Fetch endpoint](../packages/server/skills/accept-json-notes/SKILL.md)
- [sql](../packages/sql/skills/use-utils-sql/SKILL.md) — [Compile a parameterized PostgreSQL query](../packages/sql/skills/compile-postgres-queries/SKILL.md)
- [storage](../packages/storage/skills/use-utils-storage/SKILL.md) — [Reopen a saved draft with a new owner](../packages/storage/skills/reopen-saved-state/SKILL.md)
- [streams](../packages/streams/skills/use-utils-streams/SKILL.md) — [Save complete lines in bounded groups](../packages/streams/skills/batch-complete-lines/SKILL.md)
- [task](../packages/task/skills/use-utils-task/SKILL.md) — [Pause a contact import between records](../packages/task/skills/pause-contact-imports/SKILL.md)
- [telemetry](../packages/telemetry/skills/use-utils-telemetry/SKILL.md) — [Follow a saved note by request ID](../packages/telemetry/skills/trace-note-writes/SKILL.md)
- [worker](../packages/worker/skills/use-utils-worker/SKILL.md) — [Summarize a report in a separate thread](../packages/worker/skills/summarize-in-thread/SKILL.md)
- [workflow](../packages/workflow/skills/use-utils-workflow/SKILL.md) — [Replay an upload from its recorded steps](../packages/workflow/skills/replay-upload/SKILL.md)

## Install in a consuming project

Install your library dependencies through your project’s package manager.
To expose the skill to your agent, declare it separately in the consuming
project's Mise config. Replace the placeholder with a reviewed, published
Git commit containing the skill directory.

```toml
[settings.skills]
dirs = [".agents/skills", ".claude/skills"]

[skills.use-utils-packages]
source = "git::https://github.com/okikio/utils.git"
path = "packages/utils/skills/use-utils-packages"
ref = "<reviewed-commit>"
```

Review and trust the project config. Run `MISE_SKILLS_FETCH=true mise lock`,
review the lockfile, then run `MISE_SKILLS_FETCH=true mise install --locked`
and `mise skills sync`. Reload the agent session to make the skill available.
Contributors can read these same skill directories directly from this checkout.

## Use skills from npm archives

Each package ships an overview and task skills under `skills/`. Install with
`npm install @okikio/capability` or `deno add jsr:@okikio/capability`, for example.
The npm build of `@okikio/utils` bundles every focused overview and task. Its
umbrella recipes use `@okikio/utils/…` imports. The bundled focused examples use
the individual packages and list their dependencies.
Choose `use-utils-packages` and only the focused guides your agent needs. With a version that contains
the skill, use `pnpm permissions list` and `pnpm approve` to choose the links in your project.
Choose one installer for each directory. Check [pnpm agent skills](https://pnpm.io/agent-skills)
for project settings. With Mise, use the example above and substitute the package name and
directory from the links. For Schema, use `skills.use-utils-schema` and
`packages/schema/skills/use-utils-schema`.

## Select a task with Mise

A single Mise entry installs just one directory. To follow links between a task
and its overview, select both at the same revision. For example, add these two
entries alongside the `[settings.skills]` block above and repeat the lock and sync steps.

```toml
[skills.use-utils-capability]
source = "git::https://github.com/okikio/utils.git"
path = "packages/capability/skills/use-utils-capability"
ref = "<reviewed-commit>"

[skills.report-measured-usage]
source = "git::https://github.com/okikio/utils.git"
path = "packages/capability/skills/report-measured-usage"
ref = "<reviewed-commit>"
```

## Maintain the guides

Write a short `packages/<name>/skills/use-utils-<name>/SKILL.md` with an install command,
a call pattern and direct links to relevant APIs and `references/imports.md`.
Keep each complete use case in a sibling `<task>/SKILL.md`. Link back to the overview.
Show both npm and JSR dependencies, which files to save, how to run them, expected output
and how to recover from a failure. Explain who owns setup and cleanup under
`## Integrate and deploy`. Mark complete examples with `ts runnable` and `text output`.

The first task bullet in the overview supplies the umbrella recipe. Link that task
with `- [Replay an upload](../replay-upload/SKILL.md)`. In the umbrella guide,
choose a short filename and append the focused package ID.

```md
- [Replay an upload](references/upload.md) — `workflow`
```

Group related declarations in `tools/skills/topics.ts`. For example,
`page('open', 'resource/open', 'resource/inspect')` groups two source paths under
`resource/open.md` in the resource subpath. The first argument names the file
and stays stable when you revise the heading. Put short type-page labels in `tools/skills/sections.ts`.
Edit TSDoc for the API text. The catalog links repeated exports to their original
declaration and moves long types into separate pages.

Use one namespace per call. Import `resource` from `@okikio/capability` and call
`resource.define`. Keep `capability.scope` for the function that belongs to the
package itself. The skill check flags nested module names in JavaScript and
TypeScript examples, including TSDoc. This covers named module imports and grouped functions such as
`fn` from `@okikio/sql/postgres`. It leaves ordinary properties such as `ctx.input.name` alone.

Run `mise run fmt:docs` to format code blocks with two spaces and rebuild the catalog.
Use `mise run skills:catalog` to rebuild generated pages alone. Run `mise run check:skills`
for drift and `mise run test:docs` for runnable examples and links.
