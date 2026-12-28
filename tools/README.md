# Maintain repository workflows

`@okikio/tools` is the private workspace package that builds and checks Utils. A contributor chooses an owner through
native package filtering, then runs that owner's declared command. Mise selects pinned tools and composes repository
checks, resource fixtures and release operations. There is no separate package-selector or task-dispatch language.

After changing how Streams releases a reader, start with its own check and the runtime that exposed the problem:

```sh
mise run setup
pnpm --filter ./packages/streams --fail-if-no-match run check
pnpm --filter ./packages/streams --fail-if-no-match run test:node
pnpm --filter @okikio/tools --fail-if-no-match run test:bun
mise run lint:code -- packages/streams
mise run build:exports
mise run release
```

For a unique unscoped name, use `pnpm --filter dispose --fail-if-no-match run test:deno`.
For a local module edit, `deno test --frozen --related=packages/dispose/mod.ts packages/dispose` follows
Deno's import graph. Run the full owner when fixtures or runtime loading change. See the
[task guide](../docs/maintenance/08-mise-migration.md) for coverage and merge requirements.

Package names are optional selectors. pnpm also accepts paths, globs, dependencies and dependents. For example,
`pnpm --filter '@okikio/server...' --fail-if-no-match --no-sort run check` checks Server and its workspace dependencies.
`pnpm --filter '...{./packages/http}' --fail-if-no-match --no-sort run check` checks HTTP and its workspace consumers.
The source checks consume the available source graph and do not emit prerequisites for another package. `--no-sort`
therefore allows deliberate cycles introduced by test consumers without deleting those dependency declarations.

Each public `package.json` owns `check`, `test`, `test:deno`, `test:node`, `test:bun`, `build` and `bench`.
The generator copies those commands into `deno.jsonc`; it does not replace a local check with the root aggregate.
`deno task --cwd packages/http check` uses the same owner. Deno's named `--filter` can exit successfully with no matching
task, and recursive pnpm `run` can skip a missing script when another selected member has it. CI validates task
declarations with `check:packages`, then uses `pnpm --filter <selector> --fail-if-no-match --no-sort -r exec pnpm run <task>`
so every selected owner must execute its required script. CI also sets `verifyDepsBeforeRun=error`; dependency preparation
owns installation. A real task failure remains a failure in both runtimes. Member Deno checks, including the private tools owner, supplement the complete
repository TypeScript-native check. A selected package without an authored benchmark fails explicitly instead of
reporting an empty measurement as success.

| Owner | Responsibility |
| --- | --- |
| `tools/package.json`, `tools/deno.jsonc` | Private tooling dependencies, imports and native tasks. |
| `tools/packages/` | Source metadata, Deno/umbrella projections, npm ESM/declarations and installed artifacts. |
| `tools/releases/` | Sampo planning, npm-to-JSR version projection and validated publication. |
| `tools/testing/` | Native test-file discovery, host/resource admission and actual execution receipts. |
| `tools/bench/` | Retained measurements, comparisons and profiling. |
| `tools/contracts/` | Export the portable contracts to `contracts/` (`mise run contracts`) and check them (`check:contracts`): current with a fresh export, and no breaking change against the base revision without a new major version. |

The small `packages/source.ts` adapter reads pnpm's JSON listing. It validates the returned identities and selects public
source owners from that result, including nested packages and excluding private manifests. It does not crawl the workspace
or rebuild dependency traversal. `packages/exports.ts`
then reads the selected manifests and projects only declared public paths and scripts. Private source files never become
exports merely because a file finder saw them. `packages/npm/mod.ts` composes the npm artifact stages from one source
snapshot. The owners in `packages/npm/` build ESM and declarations, inspect public targets, pack archives and test clean
installed consumers. Rebuilding a selected package removes only that package's generated stage, including temporary
files left by an interrupted build.

| npm owner | Responsibility |
| --- | --- |
| `packages/npm/source.ts` | Read native workspace manifests and marked installed-consumer scenarios. |
| `packages/npm/build.ts` | Prepare one member stage and emit its JavaScript and declarations. |
| `packages/npm/inspect.ts` | Inspect public files and parsed runtime imports. |
| `packages/npm/pack.ts` | Check physical archive contents and write their hashes. |
| `packages/npm/consumer/mod.ts` | Install archives outside the checkout and compose consumer checks. |
| `packages/npm/consumer/` | Check declaration resolution, selective bundles and authored scenarios. |
| `packages/npm/command.ts` | Retain native command output and exit status. |

The imported owners do no work until the CLI calls them. The CLI owns arguments, and the stage that creates a resource
owns its cleanup. Build and pack failures retain diagnostics under `.tmp/artifacts/npm/commands/`.

`testing/run.ts` remains because tests have real host and resource contracts. Native file globs find authored tests;
the owner classifies Node, Deno, Web Worker, PostgreSQL and container requirements, launches the actual runtime and
retains its output and exit status. A package task passes its working directory. CI also retains root compositions,
tool tests and comparisons after selecting affected packages. Use `mise run test:list` to inspect ownership. Database
and container tasks fail when their required environment is absent; they do not become successful empty suites.

Tests remain next to their package; composed workflows remain in root `tests/`. Package benchmarks remain next to the
package, and cross-package measurements remain in root `bench/`. Tools select these programs without duplicating their
assertions. External-resource tests declare their database, browser or container needs; ordinary portable tests are
discovered automatically. Fixed upstream fixture inventories record provenance, not a second editable source tree.

The worker scan-retry test advances each runtime's native `node:test` timers through the complete twelve-attempt
policy. It checks both sides of every backoff delay, then verifies the terminal error and resource cleanup. A real
watchdog still detects a stuck worker. This checks the actual retry behavior without spending 7,240 milliseconds
waiting for time to pass on each runtime; service expiry tests keep their real clocks.

Repository-owned generated artifacts and execution evidence live in `.tmp/`. Existing evidence is preserved. Installed
consumers use isolated directories so this checkout's workspace dependencies cannot conceal a missing dependency.
These locations are internal test details, not application layout recommendations.

`pnpm` owns the installed workspace dependencies. When manifest membership changes, update Deno's resolution with
`deno install --lockfile-only --frozen-lockfile=false`, inspect the lock diff, then keep ordinary checks frozen. A plain
`deno install` can replace pnpm-owned optional dependency links even with the workspace's manual module setting;
use `pnpm install --frozen-lockfile` to restore the declared installed graph after such an invocation.

The tests workspace owns database drivers, test containers, comparison libraries and the validators used in
executable documentation. Benchmarks declare their runtime dependencies in `bench/package.json`. The private
tools workspace prepares Vixeny and runs Playwright, publint and Are the Types Wrong. Keep the root small.
Its schema dependency serves the generated Rust contract sample. TypeScript 7 runs the workspace and consumer
checks. The tools that read and emit declarations still use the TypeScript 6 compiler API in `tools/package.json`.
Before removing it, check `mise run skills:catalog`, `mise run test:npm` and the freeze provenance tools.

The remaining pnpm overrides protect SQL and container fixtures. Each entry in `pnpm-workspace.yaml` names the
advisory that requires it. When a parent updates, remove its override, regenerate the lock and run
`mise run check:security` and the affected integration suite. Deno audits its own lock independently.

The pinned official action checks for the latest stable Mise on every job, including cache hits.
Locally, use `mise self-update --minimum-release-age 0s` for a standalone install, or your package manager's
upgrade command. Standalone users can enable `mise settings set self_update.auto true` once.
The workspace leaves the update schedule of a shared workstation to its owner. Check tools are lazy
in `mise.toml`, so each one downloads the first time its task runs.

`mise.toml` names exact versions, and `mise.lock` records each version's download URL and SHA-256 for linux-x64,
linux-arm64, macos-arm64, macos-x64 and windows-x64, so an install fetches the same bytes everywhere. `locked = true`
makes `mise install` refuse a tool the lock does not cover: a version change fails until the lock is refreshed in the
same pull request with `mise lock`; `lockfile_platforms` in `mise.toml` names the five platforms, so a plain `mise lock`
and Renovate's both cover them. `mise run check:lock` runs `mise lock --check` offline, as the source lane does. Renovate runs
`mise lock` in Mise's safe mode when it bumps a tool, and `lockFileMaintenance` refreshes it weekly. The lock reads
other platforms' checksums from release metadata; each is verified when that platform first installs from it. The source lane runs these repository checks:

- `lint:workflows` runs jactionlint, zizmor and pinact on the workflows. zizmor and pinact use their
  online audits only in GitHub Actions; local runs stay offline.
- `lint:scripts` runs shellcheck on every shell script, and `check:lock` validates the Mise task graph.
- `check:lock` runs `mise lock --check`, which fails when a locked install would refuse a pinned tool.
- `check:secrets` runs the pinned Gitleaks scanner on the available Git history. Git's native Trace2 status must also
  confirm that the selected patch traversal completed. Missing objects or incomplete status evidence fail the task,
  even when the scanner reports no findings. Valid shallow history remains supported. Each exception in
  `.gitleaksignore` is one exact fingerprint with a comment that says why it is not a secret. Never allow a whole file
  or a whole rule.

The package tests import one another's fixtures and public types. Mise project inference rejects cycles such
as Authz and Capability. `check:packages` runs the package scripts through pnpm with `--no-sort` because they
check source files independently. Keep the test dependencies declared.

## Install the contributor skills and lint rules

After reviewing the checkout, run `mise trust`, `mise install --locked` and `mise run setup`.
Mise restores pnpm dependencies from the frozen lock when the inputs change. Run `mise run setup:skills`
to sync the [work standard](../.agents/START.md) into `.agents/work-standard`. If the link is absent,
inspect `mise skills ls` and check for an unmanaged directory at that path.

`mise run lint:code` depends on `setup:lint`. It fetches the Git object named in `mise.lock`,
verifies its commit identity, and extracts only `standard/lint` into `.tmp/engineering-lint`.
Run `mise run lint:code -- packages/streams` without installing an agent.
See the [lint policy](../lint/README.md) for diagnostics.

The current ref follows [Skills PR 29](https://github.com/okikio/skills/pull/29) until its stack lands.
After the merge, set `skills.work-standard.ref` in `mise.toml` back to `main`.
To update, review the upstream ref, run `MISE_LOCKED=false mise lock --bump --minimum-release-age 0s` and inspect the lock diff.
Both skills and lint rules use the same locked commit. Check `mise run setup`,
`mise run lint:code` and `mise run check:lock` before committing the lock.

## Rust toolchain

The root `rust-toolchain.toml` owns the Rust channel, profile, components and target that build the `@okikio/hash`
WebAssembly modules. `mise.toml` sets `idiomatic_version_file_enable_tools = ["rust"]`, so Mise reads that file and its
`RUSTUP_TOOLCHAIN` matches it. Workflows set `MISE_DISABLE_TOOLS: rust`; only the `verify:rust` job installs Rust. That job checks the Rust crates and rebuilds
every module and fails when one differs from the committed file.

`tools/security/secrets.ts` forwards native scanner arguments, stdout, stderr and nonzero exit status. For example,
`mise run check:secrets -- --log-opts='HEAD~1..HEAD'` scans a selected range, and `--staged` scans the index without
requiring unrelated history. Git owns that selection; the wrapper checks the Git processes that actually supply
patches and archive blobs. Optional remote-metadata failures remain separate. The invocation removes its temporary
trace before returning and never prints recorded arguments. Use standalone `--help` or `-h` for scanner help.
`mise run test:secrets` exercises the real pinned scanner against disposable Git histories, including missing blobs,
selected patch parents and shallow clones. The ordinary native test lanes exercise the portable status checks without
installing a scanner.

`check:security` runs `deno audit` and osv-scanner in the required source lane. Advisory databases change without a commit,
so this check never reuses an earlier pass. An exception goes in `osv-scanner.toml` with a reason and an `ignoreUntil`
date, and the check fails when an exception has expired. `mise run test:actions .github/workflows/ci.yml --event workflow_dispatch`
runs one workflow locally with act, which needs Docker. Each job shows its setup directly. Restoring downloads does not skip tests, reuse an unverified build or imply a passing check. The release
workflow reuses exact tested artifacts at the same revision.

## Reproduce a CI job locally

The [CI workflow](../.github/workflows/ci.yml) lists the same Mise tasks you can run locally.
Start with the task printed on a failing job. Run `mise run verify` for the source, runtime, documentation
and installed consumer checks. With Docker running, `mise run verify --full` runs the CI tasks in sequence,
including browser installation, the Rust rebuild and all compatible SQL pairs. This can download large
images and install system packages. Browser, Docker and database jobs need the resources listed in the
[testing guide](../docs/maintenance/01-testing.md).

| Task | What to check |
| --- | --- |
| `mise run lint` | Formatting, both code linters, workflows, scripts, security, contracts, locks and test ownership |
| `mise run check:source` | Package checks, API docs, public types, host-specific type checks and skill drift |
| `mise run verify:node` | Node tests, comparisons and native examples. Substitute `verify:deno` or `verify:bun` for the other hosts. |
| `mise run verify:docs` | Runnable README and skill examples and consumer bundles |
| `mise run verify:rust` | Rust checks and rebuild of committed Wasm |
| `mise run verify:browser` | Install Chromium and run the native browser suite |
| `mise run verify:packages` | Install browsers, test npm archives and rehearse JSR publication |
| `mise run verify:postgres` | Start a disposable database and exercise workflow recovery |
| `mise run verify:containers` | Install browser engines and run Docker recovery scenarios |
| `mise run test:interop:targets` | List the compatible clients per server for `mise run test:interop` |

### Check a stack

Mark the last PR ready and push the complete stack to that branch. CI waits three minutes on a single
runner before choosing jobs. A newer push cancels the older run. CI reads open PRs again after the wait
so a newly added child can take over. It follows same-repository head and base branches, including
ordinary stacked PRs without GitHub stack metadata. Each ready tip of a branching stack runs independently.
A draft alone leaves its ready parent eligible. If a ready PR builds on that draft, only the ready tip
runs. Restack and push the tip after changing a parent. If you close a child without merging it, dispatch
CI on the newly exposed tip. When the relationship cannot be verified, CI runs all checks.

For the tip, Mise compares the checked-out merge with the base of the bottom PR. Preview the selection
locally with `mise run --affected --affected-base origin/main --affected-explain --dry-run 'verify:*'`.
To run a specific part of a failing test suite, use the shard printed on the job.

```sh
mise run test -- --shard=1/2
mise run test:node -- --shard=2/2
mise run --force --task-cache off check:types
```

The first Deno shard also owns the isolated proxy test. Each host runs comparisons and examples once.
Test reports list the candidate files and native shard when the runtime divides the work.
Mise caches successful deterministic checks by their declared files. `outputs = []` lets tasks
that only declare affected files run afresh when selected. Never cache a security audit, a database,
a publication decision or the production of release archives. Deno caches downloads and compiler
state in `DENO_DIR`. A restored Deno directory alone never skips a test. Use `mise run verify --fresh` to bypass Mise results.

Dispatch **CI** to run all jobs immediately. Main pushes and merge queues always run the full matrix.
**Release** calls that same workflow with fresh checks and retains the tested npm archives. See
[release recovery](../docs/maintenance/03-releases.md) before retrying a partial publication.
