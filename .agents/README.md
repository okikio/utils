# Use shared guidance in Utils

Start with the [repository rules](../AGENTS.md), [programming model](../README.md) and
[workflow owner](../tools/README.md). Use [START.md](START.md) to open the upstream collection and select the applicable guidance.

## Bind the method to this repository

Utils supplies focused public libraries and the `@okikio/utils` umbrella. Start with the caller's operation,
then inspect the owning package, its public exports and the composed workflows that consume it.

| Project contract | Current owner |
| --- | --- |
| Package behavior and public API | `packages/<name>/README.md`, source and `package.json`; start at [the package directory](../docs/01-packages.md) |
| Runtime and dependency versions | [mise.toml](../mise.toml), package manifests, `deno.lock` and `pnpm-lock.yaml` |
| Source, exports and release ownership | [repository rules](../AGENTS.md) and [release procedure](../docs/maintenance/03-releases.md) |
| Checks, tests, build output and temporary evidence | [tools/README.md](../tools/README.md), `.mise/tasks/`, `tools/` and `.tmp/` |
| Active work and publication authority | The current request, actual Git branch and revision, working changes and relevant PR |

The current package determines its supported hosts and resource ownership. Select browser, worker, database and
container checks when the changed contract requires them. Examples in this collection do not select a framework,
provider or runtime for a package. The project-specific rules and commands above govern implementation.

Use `build-libraries` for public contracts, `build-devtools` for repository tooling and `deno-software` for Deno or JSR
decisions. Add the relevant domain owner, such as `build-data` or `build-apis`, when its decisions change. A `use-okikio`
reference helps locate an API; inspect current source and the exact installed release before relying on that API.

## Choose a command for the changed contract

Run these commands from the repository root. Mise owns the pinned tools and native task prerequisites.

| Purpose | Existing command |
| --- | --- |
| Inspect test ownership and external prerequisites | `mise run test:list` |
| Test one package on a selected runtime | `pnpm --filter ./packages/sql --fail-if-no-match run test:node` |
| Check workspace types | `mise run check:types` |
| Check one package's formatting or lint | `mise run check:format -- packages/sql` or `mise run check:lint -- packages/sql` |
| Check the complete repository | `mise run check` |
| Build, pack and exercise installed consumers, including the browser artifact | `mise run test:packages` |
| Inspect source publication without uploading | `mise run check:jsr` |

Replace `sql` with the affected package and select the required Deno, Node or Bun runtime. Native pnpm filters accept
package names, paths and dependency relations; Deno supports `deno task --cwd=packages/sql check`. A member check follows
that member's source graph. `mise run check:types` separately checks the full workspace and its inference fixtures.
Read test ownership before starting external services. Record actual results and
missing prerequisites separately; source, installed-artifact and browser checks support different claims.

## Use the pinned upstream guidance

The upstream project owns the shared skills, guides, references, and handbook. Follow the
[tooling guide](../tools/README.md#install-the-contributor-skills-and-lint-rules) to link the pinned bundles under
`.agents/skills` and `.claude/skills`. Each bundle carries its own supporting documents. This profile and the
[root repository rules](../AGENTS.md) describe how to apply that guidance when contributing to Utils.

## Guidance for projects that use Utils

Install the [Utils-owned consumer skills](../skills/README.md) in projects that run or use Utils.
Use the relevant package README and public API as the source for that guidance. The shared
engineering collection above supports contributors working in this repository.
