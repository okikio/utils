# Maintain repository workflows

`@okikio/tools` is the private workspace package that builds and checks Utils. A contributor chooses an owner through
native package filtering, then runs that owner's declared command. Mise selects pinned tools and composes repository
checks, resource fixtures and release operations. There is no separate package-selector or task-dispatch language.

After changing how Streams releases a reader, start with its own check and the runtime that exposed the problem:

```sh
mise run prepare
pnpm --filter ./packages/streams --fail-if-no-match run check
pnpm --filter ./packages/streams --fail-if-no-match run test:node
pnpm --filter ./packages/streams --fail-if-no-match run bench:check
pnpm --filter @okikio/tools --fail-if-no-match run test:bun
mise run check:lint -- packages/streams
mise run build:exports
mise run release
```

For a unique unscoped name, use `pnpm --filter dispose --fail-if-no-match run test:deno`.
For a local module edit, `deno test --frozen --related=packages/dispose/mod.ts packages/dispose` follows
Deno's import graph. Run the full owner when fixtures or runtime loading change. See the
[migration record](../docs/maintenance/08-mise-migration.md) for coverage and merge requirements.

Package names are optional selectors. pnpm also accepts paths, globs, dependencies and dependents. For example,
`pnpm --filter '@okikio/server...' --fail-if-no-match --no-sort run check` checks Server and its workspace dependencies.
`pnpm --filter '...{./packages/http}' --fail-if-no-match --no-sort run check` checks HTTP and its workspace consumers.
The source checks consume the available source graph and do not emit prerequisites for another package. `--no-sort`
therefore allows deliberate cycles introduced by test consumers without deleting those dependency declarations.

Each public `package.json` owns `check`, `test`, `test:deno`, `test:node`, `test:bun`, `build`, `bench` and `bench:check`.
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
| `tools/workspace/ci/plan.ts` | Exact Git changes and resource-lane policy; pnpm supplies dependency reachability. |
| `tools/workspace/ci/execute.ts` | Execute an admitted CI lane through native package commands and Mise resource tasks. |
| `tools/workspace/ci/result.ts` | Require successful results for the exact selected candidate and lanes. |
| `tools/packages/` | Source metadata, Deno/umbrella projections, npm ESM/declarations and installed artifacts. |
| `tools/releases/` | Sampo planning, npm-to-JSR version projection and validated publication. |
| `tools/testing/` | Native test-file discovery, host/resource admission and actual execution receipts. |
| `tools/bench/` | Fixture correctness, retained measurements, comparisons and profiling. |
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

The private `tests/interop` package owns the Prisma and Sequelize fixtures. Their reviewed transitive overrides live
in `pnpm-workspace.yaml` for pnpm and root `package.json` for Deno. Each selector names the exact parent version, so
it changes only that parent's dependency edge. Deno supports its own overrides; it does not read pnpm's settings.

| Parent and dependency | Installed version | Caller checked before changing the dependency |
| --- | --- | --- |
| `@prisma/config@7.10.1` → `effect` | `3.22.1` | Prisma config loading, schema decoding and invalid-field rejection. |
| `sequelize@6.37.8` → `uuid` | `11.1.1` | CommonJS UUID v1/v4 defaults, transaction and query IDs, and PostgreSQL function delimiters. |

These versions fix [the Effect advisory](https://github.com/advisories/GHSA-7589-6fvf-x4pw) and
[the UUID advisory](https://github.com/advisories/GHSA-w5hq-g745-h8pq). They do not add dependencies to the published
libraries. Review the overrides again when either parent changes, including the actual ORM callers. Config and SQL
generation probes do not replace the interoperability suite against real databases.

Regenerate pnpm's lock with `pnpm install --lockfile-only`. Deno can retain an old transitive resolution after an
override changes. If that happens, use a disposable copy of the workspace manifests and existing Deno lock. Remove
only the affected declarations in that copy, run the native lock-only install, restore the exact manifest bytes and
run it again. Drizzle's optional Prisma peer can retain Prisma's graph, so this repair also needs to remove and restore
Drizzle's root and interop declarations in the copy. Inspect the complete generated lock diff before adopting it;
unrelated package versions must remain stable. Do not edit resolved lock entries by hand. Finish with
`pnpm install --frozen-lockfile` and `deno install --lockfile-only --frozen-lockfile`, then check both advisory reports.
Both lockfiles use glob 14.0.6 for archiver-utils and minimatch 11.0.10 for glob. Check these test-only dependencies
and the cross-spawn override in both graphs after updating the container fixtures or the MCP example.

CI installs pinned tools with the official Mise action and caches pnpm downloads and Deno modules. Check tools are lazy
in `mise.toml`, so each one downloads the first time its task runs.

`mise.toml` names exact versions, and `mise.lock` records each version's download URL and SHA-256 for linux-x64,
linux-arm64, macos-arm64, macos-x64 and windows-x64, so an install fetches the same bytes everywhere. `locked = true`
makes `mise install` refuse a tool the lock does not cover: a version change fails until the lock is refreshed in the
same pull request with `mise lock`; `lockfile_platforms` in `mise.toml` names the five platforms, so a plain `mise lock`
and Renovate's both cover them. `mise run check:lock` runs `mise lock --check` offline, as the source lane does. Renovate runs
`mise lock` in Mise's safe mode when it bumps a tool, and `lockFileMaintenance` refreshes it weekly. The lock reads
other platforms' checksums from release metadata; each is verified when that platform first installs from it. The source lane runs these repository checks:

- `check:actions` runs jactionlint, zizmor and pinact on the workflows and local actions. zizmor and pinact use their
  online audits only in GitHub Actions; local runs stay offline.
- `check:shell` runs shellcheck on every shell script, and `check:lock` validates the Mise task graph.
- `check:lock` runs `mise lock --check`, which fails when a locked install would refuse a pinned tool.
- `check:secrets` runs the pinned Gitleaks scanner on the available Git history. Git's native Trace2 status must also
  confirm that the selected patch traversal completed. Missing objects or incomplete status evidence fail the task,
  even when the scanner reports no findings. Valid shallow history remains supported. Each exception in
  `.gitleaksignore` is one exact fingerprint with a comment that says why it is not a secret. Never allow a whole file
  or a whole rule.

CI selects affected packages with pnpm. The experimental Mise workspace graph includes development dependencies
and currently rejects a cycle between Schema and Collection. Schema imports Collection in its runtime code,
and Collection imports Schema in a browser fixture. Both dependencies belong in the package manifests.

## Install the contributor skills and lint rules

From the Utils root, use Mise 2026.12.8 or newer. Review `mise.toml` before trusting the checkout.

```sh
mise trust
mise run prepare:skills
```

The task installs the required tools and fetches the shared catalog pinned in `mise.lock`. It then links the shared
catalog and the [Utils-owned skills](../skills/README.md) into `.agents/skills` and `.claude/skills`.
The Utils-owned links follow the files in the current checkout.
The pinned [generated install tree](https://github.com/okikio/skills/tree/5b3957f43ea8092d09ecfe3047b8f88677716e66/plugins/okikio-guidance/skills)
contains 29 self-contained skill directories. The [Skills source tree](https://github.com/okikio/skills/tree/main/skills)
keeps authored skills under `skills/`. Its publication workflow builds the `plugins/` layout on the `install` branch.
After setup, open a new agent session and use the [Utils entrypoint](../.agents/START.md) to reach the guides and handbook.

Deno and Oxlint load their plugin from the locked npm archive. For linting, run `mise run prepare`, then `mise run check:lint`.
Use `mise run check:lint -- packages/streams` for a focused check. See the [lint policy](../lint/README.md)
for diagnostics. Restore missing lint dependencies with `mise run prepare`.

For guidance problems, use `mise skills ls` to see the fetched catalog and its revision. If a skill is listed but its
link is missing, inspect the sync output for a collision. Mise preserves directories and links it did not create.
Move a conflicting local copy to a location you own, then rerun setup. A plain `mise skills sync` links the cached
catalog. Use `mise run prepare:skills` when its files are missing.

For an upgrade, review the new guidance distribution’s `source.json` and bundled documents. Set `skills.engineering.ref` in `mise.toml` to the full distribution
commit. Run `MISE_SKILLS_FETCH=true MISE_LOCKED=false mise lock`, review member names, commits and checksums, and run
`mise lock --check`. Repeat the setup above. Keep both Mise files together when committing or rolling back.

## Rust toolchain

The root `rust-toolchain.toml` owns the Rust channel, profile, components and target that build the `@okikio/hash`
WebAssembly modules. `mise.toml` sets `idiomatic_version_file_enable_tools = ["rust"]`, so Mise reads that file and its
`RUSTUP_TOOLCHAIN` matches it. Workflows set `MISE_DISABLE_TOOLS: rust`; only the `rust` lane installs Rust. That lane
runs when the toolchain file, `packages/hash/rust/` or `tools/packages/wasm*` changes, or when the plan is broad. It runs
`check:rust` (`cargo fmt --check` and `cargo clippy` with warnings denied) and `build:wasm -- --verify`, which rebuilds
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
date, and the check fails when an exception has expired. `mise run ci:act .github/workflows/ci.yml --event workflow_dispatch`
runs one workflow locally with act, which needs Docker. Each job shows its setup directly. Restoring downloads does not skip tests, reuse an unverified build or imply a passing check. The release
workflow reuses exact tested artifacts at the same revision.

Successful work now writes the download cache explicitly. A read-only planner does not save a partially warmed
store before the test jobs can populate it. Cache identity includes the operating system, CPU architecture, actual
tool versions and native lockfiles; frozen installation still verifies dependencies after a restore. Every job runs on
GitHub's hosted `ubuntu-latest` runner. The local actions under `.github/actions/` own the dependency download cache,
the Deno compiler cache and native stack selection, so each workflow step names what it restores or saves.

Browser, installed-package and container jobs also restore native Playwright downloads. Keys include the installed
Playwright version, operating system release, architecture and selected browser set. Chromium has its own cache;
the existing package and container preparation share an all-browser cache. Each native installer still runs with
`--with-deps`, then each selected test runs against the current source. The cache does not contain Ubuntu packages,
browser profiles or test results. Successful trusted runs can save downloads under GitHub's ordinary ref scope;
PR cache writes cannot populate main or release caches. Cache failures fall back to normal installation.

Most jobs have a 10-minute limit. Each SQL target has 30 minutes. Ordinary PRs and the top of a native GitHub stack run every affected lane; the top
compares its combined candidate with the ultimate stack base. Lower stack layers run only the source checks. A PR
that joins a native stack after its last push is reselected on its next push or a rerun. Source checks include formatting, both lint engines and security scans. Merge groups, main pushes,
manual dispatches and release qualification run every lane.

Three changes keep the long lanes inside the limit:

- **Shards.** The PostgreSQL and container suites run one test file at a time, so CI splits their files across
  parallel jobs: two for PostgreSQL and three for containers (`--shard <index>/<total>`). Files are sorted by path
  and dealt in turn, so each file runs in exactly one shard. Only the container shard that runs a browser test
  installs the Playwright engines.
- **Images.** `tests/fixtures/images.ts` pins every image the tests start, including the testcontainers Ryuk
  sidecar. The container and PostgreSQL jobs load them from one Actions cache entry keyed by that file, and pull
  only what the archive did not restore (`.github/actions/cache/image`). The PostgreSQL job starts its database
  from that image each time the database lane runs.
- **Documentation.** The README example check runs one document per CPU core. Each document keeps its own
  temporary directory and runs its examples in order.

Benchmark correctness and copyable examples now share one hosted runner because neither needs PostgreSQL,
Chromium or a separate service. Mise installs the native toolchain and prepares the frozen package graph once.
The benchmark correctness step runs when selected; the copyable examples run on Deno, Node and Bun when selected.
The latter steps continue after a preceding failed check unless the job is cancelled. A failure in any selected step
fails the shared job. `Required checks` verifies the selected benchmark and example lanes against that one result;
it never considers a skipped or failed combined job successful.

Source checks fan out into two jobs after selection. The policy job checks formatting, lint, security and test registration.
The packages job checks manifests, documentation and types. Both run with task-cache reuse disabled, retain per-task
timings in their summaries, and must succeed for the shared source result to pass. Full planning starts with Node
and selects all owners without restoring the workspace dependencies. Selective planning still uses pnpm's workspace graph.

Sharing setup may reduce billed seconds. Measure a successful hosted run
and check the repository's protected required check names before merging, because the individual
`Benchmark correctness` and `Copyable examples` job names become one combined status.

For complete checks before landing a stack, dispatch **CI** on its exact top branch. A lower layer reports its
expensive checks as deferred and skips the required aggregate. It does not certify a passing top. The selected top's
aggregate requires actual success from every selected lane and rejects missing, failed, cancelled or unexpectedly
skipped work. Before landing only a lower prefix, dispatch the complete checks on that prefix. Repository branch
rules must enforce the intended stack landing policy; this workflow does not change those rules.

Affected runtime checks use package manifests to include changed packages and their transitive runtime, peer,
optional and development consumers. Root compositions, tool tests, benchmarks and library comparisons remain in
the selection. Empty owner lists mean all packages. Full checks and release checks retain the complete runtime
matrix and the exact tested npm candidate handoff.

Tests and fixtures declare their cross-package imports as native development dependencies. The import-ownership
test parses the actual source and verifies that the planner retains each observed consumer, including type imports
and literal dynamic imports. Computed module addresses require a complete runtime selection. Git renames retain
both the old and new paths so moving a file cannot hide its previous package's consumers. These development edges
do not change the runtime dependency graph used to build or publish npm candidates.

The source, runtime and documentation cohorts also use the native Deno compiler cache (`.github/actions/cache/deno`). It stores only Deno's
module analysis, compiler databases and generated code, separately from dependency downloads. Deno still checks
current source and executes each selected command. Full CI and release checks reuse this state by default. Select
**fresh** when dispatching CI or Release to bypass compiler-state restore and save during a diagnostic run.
Selecting all checks and rebuilding compiler state are separate choices. This cache is neither a test-success
receipt nor a release artifact.

Pull requests select affected owners and resource lanes. Merge groups, main pushes,
manual qualification and releases run the full plan. Each selected job executes its
checks, including all compatible SQL pairs. A failed, skipped or missing selected
job fails the aggregate. Configure branch protection to require the merge queue
and its Required checks job. A selective PR check alone cannot enforce this policy.

A new PR run cancels the preceding run for that PR. Ordinary manual CI uses the exact source SHA
as its concurrency identity, so an automatic PR update cannot interrupt a complete manual check. The single
pending slot coalesces ordinary requests with the same inputs; it does not skip a request already running or
reuse its test result. Each **fresh** attempt has its own identity and executes independently. Changeset checks
restore shared downloads. Only successful main pushes can save them.

Read [testing](../docs/maintenance/01-testing.md), [packaging](../docs/maintenance/02-packaging.md),
[releases](../docs/maintenance/03-releases.md) and [artifact ownership](../docs/maintenance/05-artifacts.md) for the contracts
behind these commands. JSR renders API reference from public source comments; longer explanations belong in `docs/`.
