# Install Utils guidance in an application

Set up the skill for the operation your project needs. An invoice importer can read CSV, validate an
invoice ID and stop a nested import when its caller cancels. Install only the guidance for those
operations and add the packages that implement them with your normal package manager.

| Your operation | Package | Skill path in Git |
| --- | --- | --- |
| Check an invoice ID, validate a request or convert a date | `@okikio/schema` | `packages/schema/skills/validate-data-with-okikio-utils` |
| Parse an import CSV or export data for a spreadsheet | `@okikio/format` | `packages/format/skills/import-csv-with-okikio-utils` |
| Give nested work a deadline or stop waiting for a result | `@okikio/context` | `packages/context/skills/cancel-work-with-okikio-utils` |
| Record usage or display a breakdown when metadata is missing | `@okikio/capability` | `packages/capability/skills/report-measured-usage` |

## Install with Mise

Use Mise 2026.12.8 or newer. In the consuming project's `mise.toml`, add the skill path from the
table. Replace `REVIEWED_COMMIT` with the full commit SHA you reviewed. Pick a revision whose guide
matches the APIs you installed. For another operation, add another `[skills.<name>]` entry with its own
name and path.

```toml
[settings]
experimental = true
lockfile = true

[settings.skills]
dirs = [".agents/skills", ".claude/skills"]

[skills.validate-data-with-okikio-utils]
source = "git::https://github.com/okikio/utils.git"
path = "packages/schema/skills/validate-data-with-okikio-utils"
ref = "REVIEWED_COMMIT"
```

For a local checkout, use `git::file:///absolute/path/to/utils` as the source. Use the full SHA of a
commit in that checkout. This lets a local application use a reviewed skill before it reaches GitHub.

Review and trust the project config. Create the lock once, review it with the config, and commit both.

```sh
mise trust
MISE_SKILLS_FETCH=true mise lock
```

On a fresh checkout, use the locked source and link it into the project.

```sh
MISE_SKILLS_FETCH=true mise install --locked
mise skills sync
mise skills ls
```

Open a new agent session so it can discover the linked skill. Its description tells the agent when
to use it. If the agent does not load skills on its own, tell it to read
`.agents/skills/validate-data-with-okikio-utils/SKILL.md` when it works on validation or codecs.
The skill leads to its bundled example and the package README for the full contract.

## Use another installer

Skills.sh can install a skill directly from the Git source. For example, specify the reviewed commit
and skill directory in a GitHub tree URL.

```sh
npx skills add https://github.com/okikio/utils/tree/REVIEWED_COMMIT/packages/schema/skills/validate-data-with-okikio-utils
```

Once the skill ships in your installed npm version, pnpm 12.11 or newer can discover it in a direct
dependency. Approve the specific skill with `pnpm approve`. A project can also record the approval
in `pnpm-workspace.yaml` and run a fresh install.

```yaml
permissions:
  '@okikio/schema':
    skills: [validate-data-with-okikio-utils]
```

Use one installer for a given skill in a project. Confirm the link points to the intended revision
or installed dependency and that the relative `references/example.md` file opens. Review the
[package manager guidance](https://pnpm.io/agent-skills) and the
[Skills CLI command reference](https://github.com/vercel-labs/skills/blob/main/docs/commands.md).

## Read the installed docs

Hover over the function for its call contract and a short example. The package README and focused
guides ship beside the built modules. From a typical Node installation, the Codec guide is at
`node_modules/@okikio/schema/codec/README.md`. From a JSR package page, use **Docs** for the
declared exports. Check the version on the page before copying an example.
