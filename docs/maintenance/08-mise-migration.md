# Utils migration record

Start from Utils `002aa79d` and Skills `53a22037`. The lists below cover tracked programs at those revisions and their replacements.
A verification command identifies the contract to exercise. It does not imply that a release, soak or hosted job ran.

## Restore one checkout

Run `mise run prepare` for the locked development dependencies. Run `mise skills sync` for guidance.
Only the second operation needs the skill catalog. Open [.agents/START.md](../../.agents/START.md) for the project router.
The old 1.5.0 copy under `.agents` and its source receipt gave way to the Mise declaration and skill lock.
The project retains both host instructions and two local skills. The 29 shared skills come from
`5b3957f43ea8092d09ecfe3047b8f88677716e66`. Its published catalog contains 29 skills and leaves lint to the project dependency.
A disposable consumer verified the lock and installed all 29 into both agent directories.
Retain the untracked local `.agents/scripts/` investigations outside the install. They have no CI callers.
The historical audits are `audit-benchmarks.mjs`, `audit-npm-projection.mjs`, `audit-qualification.mjs`,
`audit-release.mjs` and `audit-workspace.mjs`. Use the tracked benchmark, npm, CI, release and package checks
for current evidence. Those programs do not certify old local research snapshots.

The [lint guide](../../lint/README.md) describes independent updates. The local npm archive is a development dependency
with a pnpm integrity digest. Compare its four files with Skills `lint/` when updating. A missing dependency should
fail lint. Never fall back to a plugin under an agent directory. The previous working copy's `lint/engineering.mjs`
and `lint/baseline.json` are gone. Both engines check all eligible exports and the 500-line limit.
`lint/engineering.test.mjs` exercises 500 and 501 lines, missing docs, skill imports, public imports and two consecutive
fixes without guidance installed. Only the CSV source path has a proven rewrite in both package manifests.

## Choose the smallest useful run

- Run `pnpm --filter dispose --fail-if-no-match run test:deno` for one owner. A missing owner exits nonzero.
  Mise 2026.12.8 and 2026.12.9 both rejected the current manifests in a disposable checkout. Authz depends on Capability
  at runtime, and Capability uses Authz in development. Keep both edges.
  The current CI planner still widens changes through package dependencies. No fuzzy selector or new package task is needed.
- Run `deno test --frozen --related=packages/dispose/mod.ts packages/dispose` for a local edit.
  This selected one module with two steps, against four modules with twenty steps for the owner.
  A changed fixture or dynamic load can escape this filter. Use the owner or complete suite for admission.
- `tools/testing/run.ts` passes whole package directories to Deno. The CLI ignore list replaces member exclusions,
  so discovery supplies all rejected files and fixture directories. Compare the native output with `mise run test:list`.
  The package probe found 311 ordinary modules plus one isolated proxy. Broad discovery across all roots admitted
  extra integration tests. Keep explicit targets for mixed trees, Node, Bun, comparisons and resource tests.
  See `tools/testing/discover.test.ts` for selector, shard and host cases.
- `mise run verify` covers source and package consumers. Database, browser, container, Rust and interoperability
  lanes in Quality have additional requirements. Soak remains opt-in.

## Qualify the candidate

The previous `.github/actions/cache/result/action.yml` could substitute a prior result for execution.
It and the SQL success ledger are removed. `quality.yml` runs each selected lane. The source lane uses
`ci:source` for formatting, lint, security and source checks. `tools/workspace/ci/execute.ts` forces its Mise
tasks with artifact reads and writes off. Matrix construction uses the test suite's actual clients, targets and
reachability relation. `matrix.test.ts` checks the set of pairs, duplicates and serial limits.
`plan.test.ts`, `execute.test.ts` and `result.test.ts` cover selection, execution and rejection of missing results.

PRs targeting another stack branch can select affected work. PRs targeting `main` run every qualification lane, including
lower stack layers. Merge groups, main pushes, manual dispatches and release checks run the full plan too.
The aggregate rejects missing lanes and narrowed package selections. The release also requires a recorded main pass.

The GitHub **Main qualification** ruleset requires the current base, GitHub Actions' **Quality / Required checks**
and rebase merging. This repository belongs to a personal account, so users merge through an up-to-date PR.

Keep downloads and Deno compiler state separate from test outcomes. The local `check:wasm` pilot caches only the
byte comparison with explicit inputs and no restored files. Inspect with `mise cache task check:wasm --json`.
Two disposable copies shared an isolated artifact directory. The second restored the first result. Adding one byte to
raw SHA-2 or adding a hidden file under its Rust source caused a cache miss and a failed check. Restoring the original
bytes reused the first entry. With `--force --task-cache off`, the checker executed with zero cache lookups.
This proves restoration across local directories. Hosted runner restoration remains unverified. Rebuild with
`mise run build:wasm -- --verify`. No benchmark, security scan or runtime result is admitted from this cache.

### Performance evidence

[Main run 49771871921](https://github.com/okikio/utils/actions/runs/49771871921) took 23m42s across 23 jobs.
Source took 61s, Deno 150s, Node 74s and Bun 57s. Interoperability was skipped, so this is a partial reference.
The hosted PR baseline on 2026-12-16 was 8m41s median and 31m04s p95, including runner wait, across 14 successful
PR runs with the same 17 successful Quality jobs. Timing starts when GitHub creates the run and ends when Required
checks finishes. The [newest sampled run](https://github.com/okikio/utils/actions/runs/49774674042) was also the
slowest and is the nearest-rank p95 for this sample.

[Full candidate run 50215815915](https://github.com/okikio/utils/actions/runs/50215815915) qualified with 37 successful
jobs in 8m16s, including all 19 PostgreSQL interoperability targets. The 16 shared Quality jobs finished by 5m42s
versus an 8m07.5s baseline median. The source lane finished in 3m08s versus a 2m44.5s baseline median.
Elapsed times include runner wait. The candidate is one observation and has no median or p95 of its own.

Three alternating local invocations of the original and changed `.mise/tasks/check/lint.sh` on macOS arm64 took
2.76/0.58/0.61s and 12.33/13.72/7.87s respectively. The original ran Deno alone. The candidate checks more files,
two engines and fixture tests. Other suites ran concurrently. These numbers show local cost, not a hosted speedup.
Twelve alternating local runs of the Wasm byte check measured 64 ms median and 79 ms p95 with read-only cache hits,
versus 149 ms median and 177 ms p95 with forced execution and caching off. This check restores only 43 bytes of
output, and the measurements exclude hosted cache transfer.
Compare hosted runs on the same runner class with the same selected jobs and separate cold and warm compiler runs.
Record wall time, runner seconds, selected versus executed jobs and the SQL pair count before claiming savings.

## Local verification on 2026-12-16

The initial working copy recorded 288 undocumented exports and 58 oversized files. Checking later local exports
found another 134 diagnostics during the refactor. These counts come from successive scans, not one snapshot.
All 58 original owners now have at most 493 lines. Both engines passed without a lint baseline.
The release scanner separately recognizes three historical false positives at exact lines of commit
`20c42698`. They are numbered mock credentials in redaction tests. No current file or rule is excluded for them.

| Check | Observed result | Limit |
| --- | --- | --- |
| Frozen prepare, forced check and CI source lane | Passed. The source lane took 51.87s locally. Contract comparison against `002aa79d` also passed. | Hosted API-backed workflow audits still require a GitHub run. |
| Native source suites | Deno passed including the separately launched proxy. Node passed with seven skips and Bun with one skip. | Host-specific tests depend on their actual host. |
| PostgreSQL and Docker | 406 database tests and 63 container tests passed without skips. | The optional two-hour soak is separate. |
| SQL interoperability | The matrix test compared every pair with the live suite inventory. PostgreSQL 18 passed 21 clients plus the diagnostics test. | The other 18 targets still need live qualification. |
| Package consumers | npm pack and install, isolated consumer types and execution, bundles, source and installed browser checks passed. | No registry publication. |
| Examples and correctness | Runnable docs, three-host examples and comparisons, benchmark correctness, Rust crates, Wasm rebuild and secret scanner fixtures passed. | Correctness checks do not measure throughput. |

The benchmark correctness run originally left `packages/.tmp/bench/file-policy`. Version discovery then tried
to open a nonexistent package manifest there. The file benchmark now uses the root `.tmp` directory.
Running benchmark correctness, the CI source lane and the forced aggregate in that order passed.
The release checker still rejects malformed package directories.

After moving the portable-test rule, `mise run verify` completed in 5m17s on macOS arm64. It ran the source gate,
Deno, Node and Bun suites, runnable documentation, bundles and Chromium. The npm archive inspection covered 28
packages and 703 public subpaths. The JSR dry run covered all 28 packages. Node reported seven skips and Bun one.
This run does not qualify the hosted merge group, all PostgreSQL targets or the release itself.

## Program inventory

Paths are relative to `tools/`. Retained programs keep their callers and files.
Tests in each group exercise the indicated contract, including negative paths.
Release plans and source tests cannot establish successful publication.

### `tools/bench`

Retain `check.ts`, `claim.ts`, `compare.test.ts`, `compare.ts`, `inputs.test.ts`, `inputs.ts`, `measure.test.ts`, `measure.ts`, `output.test.ts`, `output.ts`, `package.ts`, `parity.ts`, `queue.ts`, `run.ts`, `suite.test.ts`, `suite.ts`, `validate.test.ts`, `validate.ts`.

Benchmark workload, inputs and result provenance. Verify with bench:check and bench tests.

### `tools/bench/challenger`

Retain `compare.test.ts`, `compare.ts`, `contract.ts`, `execute.ts`, `prepare.ts`, `repeat.ts`, `variant.ts`.

Independent competitor preparation and comparison. Verify with prepare:challengers, test:comparisons and compare.test.ts.

### `tools/bench/freeze`

Retain `prepare.ts`, `provenance.ts`, `summarize.ts`, `verify.ts`.

Frozen versus plain source and byte identity. Verify with bench:freeze:prepare and bench:freeze:check.

### `tools/bench/profile`

Retain `bun.ts`, `gate.ts`, `mod.ts`, `process.ts`, `render.ts`, `startup.ts`, `types.ts`, `worker.ts`, `imports.ts`, `programs.ts`.

Process isolation, probes and report rendering. Verify with bench:profile and bench:profile:bun.

### `tools/contracts`

Retain `check.ts`, `export.ts`, `gate.test.ts`, `gate.ts`, `mod.test.ts`, `mod.ts`.

Contract snapshots and compatibility. Verify with check:contracts and gate.test.ts.

### `tools/packages`

Retain `browser.ts`, `bundles.ts`, `check.test.ts`, `check.ts`, `docs.ts`, `exports.ts`, `imports.test.ts`, `source.test.ts`, `source.ts`.

Source ownership, export projection and consumer checks. Verify with check:packages, test:bundles and package tests.

### `tools/packages/npm`

Retain `build.ts`, `command.ts`, `files.ts`, `inspect.ts`, `mod.ts`, `pack.ts`, `source.ts`.

Build, inspect and physically install archives. Verify with test:npm.

### `tools/packages/npm/consumer`

Retain `bundles.ts`, `isolated.ts`, `mod.ts`, `scenarios.ts`, `types.ts`.

Independent installed ESM and declaration consumers. Verify with test:npm.

### `tools/packages/wasm`

Retain `cargo.ts`, `catalog.ts`, `mod.ts`, `vectors.ts`.

Rust toolchain, vectors and committed bytes. Verify with check:wasm and build:wasm -- --verify.

### `tools/releases`

Retain `candidates.ts`, `first.ts`, `github.ts`, `independent.ts`, `jsr.ts`, `links.ts`, `plan.ts`, `publish.ts`, `versions.ts`.

Version, registry and release evidence. Verify with check:packages and release plan. Live publication remains separate.

### `tools/security`

Retain `check.test.ts`, `check.ts`, `secrets.integration.ts`, `secrets.test.ts`, `secrets.ts`.

External advisory and secret databases. Verify with check:security, check:secrets and test:secrets.

### `tools/testing`

Retain `audit.test.ts`, `audit.ts`, `browser.ts`, `consumer.ts`, `discover.test.ts`, `discover.ts`, `portable.ts`, `resolve.ts`, `run.ts`.
The new `family.ts` owns the classification used by discovery and both lint engines.

Host admission, browser and installed consumers. Verify with check:tests, test, test:browser and test:consumer.

### `tools/testing/examples`

Retain `execute.ts`, `inventory.test.ts`, `inventory.ts`.

Runnable example discovery and execution. Verify with test:examples on all three hosts.

### `tools/testing/hono`

Retain `corpus.ts`, `inventory.ts`, `links.ts`, `registration.ts`, `scope.ts`, `types.ts`.

Pinned Hono behavior and upstream case coverage. Verify with check:tests and native source tests.

### `tools/testing/parser`

Retain `check.ts`.

Parser consumer isolation. Verify with parser fixture and native tests.

### `tools/testing/parser/fixtures`

Retain `probe.ts`.

Isolated parser input. Verify with testing/parser/check.ts.

### `tools/workspace`

Retain `evidence.test.ts`, `evidence.ts`, `stack.test.ts`, `stack.ts`.

Revision, native stack and release evidence. Verify with stack.test.ts and evidence.test.ts.

### `tools/workspace/ci`

Retain `execute.test.ts`, `execute.ts`, `plan.test.ts`, `plan.ts`, `result.test.ts`, `result.ts`, `revisions.test.ts`.

Affected owners, lane execution and status aggregation. Verify with plan, execute, revisions and result tests.

Move direct Deno API access in portable tests from `tools/testing/audit.ts` to the shared Deno and Oxlint visitor in
`lint/portable.mjs`. The fixtures run both engines against a portable test, a Deno-owned test, a host fixture and
a type-only Deno reference. The registration audit still needs classified test families, registration calls and a
zero-test check. Its tests cover imported aliases and type-only fixtures. Retain the portable compiler fixture to
detect absent-host type dependencies. Keep package manifest,
bundled output, database and external advisory checks with their native owners.

In `tools/testing/interop/`, remove `cli.ts`, `graph.ts`, `keys.ts`, `keys.test.ts`, `ledger.ts` and `lock.ts`.
Replace their CI scheduling role with `matrix.ts` and `matrix.test.ts`. Retire result reuse entirely.
In `workspace/evidence.ts`, retain release verification and remove the old result-reuse path.
The profile process and startup modules now import the extracted programs and imports modules.
Freeze provenance includes `bench/freeze/workloads.ts` alongside the runner.

## Mise task migration

Each removed path below is relative to `.mise/tasks/`. The task column identifies the repository caller
and the direct verification command after `mise run`. Consolidated commands live in `mise.toml`.
Use `mise tasks validate` for registration and run the relevant task to verify behavior.
For live services and timing experiments, prepare their documented resources first.

| Original file | Decision | Task | Contract |
| --- | --- | --- | --- |
| `bench/challengers.sh` | Consolidate | `bench:challengers` | Record counterbalanced independent HTTP implementation measurements |
| `bench/check.sh` | Consolidate | `bench:check` | Run all untimed benchmark fixture checks in isolated processes |
| `bench/claim.sh` | Consolidate | `bench:claim` | Measure concurrent PostgreSQL workflow claims against an explicit disposable database |
| `bench/compare.sh` | Consolidate | `bench:compare` | Compare six fresh counterbalanced HTTP parity measurements |
| `bench/fairness.sh` | Consolidate | `bench:fairness` | Measure the fair PostgreSQL workflow claim against the scheduling load scenarios on an explicit disposable database |
| `bench/freeze/check.sh` | Retain | `bench:freeze:check` | Validate the prepared frozen/plain experiment without timing or rewriting evidence |
| `bench/freeze/prepare.sh` | Retain | `bench:freeze:prepare` | Prepare current frozen/plain treatments and record verified dependency provenance |
| `bench/freeze/run.sh` | Consolidate | `bench:freeze:run` | Measure prepared frozen/plain treatments; pass --output and --seed for new evidence |
| `bench/freeze/summarize.sh` | Consolidate | `bench:freeze:summarize` | Summarize explicit freeze reports from one source checkpoint with raw-file hashes |
| `bench/freeze/verify.sh` | Consolidate | `bench:freeze:verify` | Verify freeze source, dependency and treatment hashes; read-only unless --write |
| `bench/npm.sh` | Consolidate | `bench:npm` | Measure installed npm root imports; --check validates fixtures without timing |
| `bench/profile.sh` | Consolidate | `bench:profile` | Record isolated native CPU profiles for selected workloads |
| `bench/profile/bun.sh` | Consolidate | `bench:profile:bun` | Record JavaScriptCore CPU profiles for selected HTTP workloads |
| `bench/queue.sh` | Consolidate | `bench:queue` | Measure bounded PostgreSQL queue completion batches against an explicit disposable database |
| `bench/run.sh` | Remove duplicate | `bench` | Record native benchmark reports with exact inputs and runtime metadata |
| `build/exports.sh` | Consolidate | `build:exports` | Regenerate umbrella forwarding modules from focused package exports |
| `build/npm.sh` | Consolidate | `build:npm` | Build ESM and declarations for all publishable packages |
| `check/actions.sh` | Retain | `check:actions` | Validate the GitHub Actions workflows and local actions |
| `check/contracts.sh` | Consolidate | `check:contracts` | Check that contracts/ is current and has no breaking change against a base revision (--base, or the pull request base) |
| `check/docs.sh` | Consolidate | `check:docs` | Check the TSDoc of every public export with deno doc --lint |
| `check/exports.sh` | Consolidate | `check:packages` | Check focused-package and umbrella export agreement |
| `check/format.sh` | Consolidate | `check:format` | Check formatting without modifying authored files |
| `check/hono.sh` | Consolidate | `check:tests` | Check pinned Hono fixture source and executable mappings |
| `check/jsr.sh` | Retain | `check:jsr` | Validate JSR source publication without uploading any package |
| `check/lint.sh` | Retain | `check:lint` | Lint authored TypeScript and JavaScript |
| `check/lock.sh` | Consolidate | `check:lock` | Check that mise.lock covers every pinned tool on every locked platform |
| `check/members.sh` | Consolidate | `check:packages` | Check native library and tooling owners without ordering source-only test dependencies |
| `check/packages.sh` | Consolidate | `check:packages` | Check publishable package metadata and targets |
| `check/portable.sh` | Consolidate | `check:portable` | Compile browser, worker and Node consumer views without unrelated runtime globals |
| `check/rust.sh` | Consolidate | `check:rust` | Check formatting and lints of the hash Rust workspace |
| `check/secrets.sh` | Consolidate | `check:secrets` | Scan the commit history for committed secrets with gitleaks |
| `check/security.sh` | Consolidate | `check:security` | Check locked dependencies against published advisories |
| `check/shell.sh` | Retain | `check:shell` | Check authored shell scripts with shellcheck |
| `check/tasks.sh` | Consolidate | `check:lock` | Validate the mise task graph |
| `check/tests.sh` | Consolidate | `check:tests` | Audit automatically discovered tests and their declared host requirements |
| `check/types.sh` | Consolidate | `check:types` | Compile source and public inference fixtures |
| `check/versions.sh` | Consolidate | `check:packages` | Check package and JSR release-version agreement |
| `check/wasm.sh` | Consolidate | `check:wasm` | Check that committed hash WebAssembly modules match their Rust source |
| `ci/act.sh` | Retain | `ci:act` | Run a GitHub Actions workflow locally with act |
| `contracts.sh` | Retain | `contracts` | Export the portable contracts to contracts/ and regenerate the Rust types of crates/effect |
| `prepare/browser.sh` | Consolidate | `prepare:browser` | Install selected browser revisions from the pinned Playwright package |
| `prepare/challengers.sh` | Consolidate | `prepare:challengers` | Emit the pinned competitor fixture for comparison tests and benchmarks |
| `prepare/node.sh` | Consolidate | `prepare:node` | Install the frozen workspace dependency graph |
| `release/check.sh` | Remove duplicate | `release` | Check Sampo release metadata without running source tests again |
| `test/browser.sh` | Consolidate | `test:browser` | Test real Chromium input, pointer capture and module Worker ownership |
| `test/browser/artifact.sh` | Consolidate | `test:browser:artifact` | Test real Chromium against the installed npm archive consumer |
| `test/bun.sh` | Consolidate | `test:bun` | Run the same discovered portable tests and Bun Web Workers; optional selectors |
| `test/bundles.sh` | Retain | `test:bundles` | Test consumer bundles and browser-selected exports in a Web API host |
| `test/comparisons.sh` | Consolidate | `test:comparisons` | Run prepared library comparisons: deno, node or bun, then optional selectors |
| `test/consumer.sh` | Retain | `test:consumer` | Run canonical tests against installed artifacts on Deno, Node ESM and Bun |
| `test/containers.sh` | Consolidate | `test:containers` | Test worker recovery, streaming through nginx and PostgreSQL promotion with Docker |
| `test/crates.sh` | Retain | `test:crates` | Format-check, lint and test the contract crates of the root Cargo workspace |
| `test/docs.sh` | Consolidate | `test:docs` | Compile and execute maintained documentation examples |
| `test/examples.sh` | Consolidate | `test:examples` | Execute workspace examples on an explicit native runtime |
| `test/interop.sh` | Consolidate | `test:interop` | Run the SQL package through every ORM, driver, pooler and PostgreSQL-compatible server with Docker |
| `test/list.sh` | Consolidate | `test:list` | List all tests with runtime or resource requirements |
| `test/node.sh` | Consolidate | `test:node` | Run discovered portable tests and native Node adapters; optional selectors |
| `test/npm.sh` | Consolidate | `test:npm` | Build, inspect, pack and test physically installed npm archives |
| `test/postgres.sh` | Consolidate | `test:postgres` | Test workflow recovery, durable queues and persisted state against explicit UTILS_TEST_DATABASE_URL |
| `test/secrets.sh` | Consolidate | `test:secrets` | Verify secret scanning with the pinned scanner and disposable Git repositories |
| `test/soak.sh` | Consolidate | `test:soak` | Run opt-in two-hour PostgreSQL writes, lease renewal and primary promotion |

## Source and test splits

The original owner stays at its path. Extracted modules are imported by the owner or its test registration.
Package test fragments live under fixture directories to avoid publishing them or registering them twice.
Use the native source suites for portable cases, the installed consumers for public entrypoints,
and `test:postgres` for durable store and recovery cases. Use the real interoperability matrix for SQL clients.

| Owner | Extracted modules |
| --- | --- |
| `bench/freeze/mod.bench.ts` | `workloads.ts` |
| `packages/activity/http/duplex.test.ts` | `duplex-heartbeat.ts`, `duplex-terminal.ts`, `duplex-fixture.ts` |
| `packages/activity/http/duplex.ts` | `frames.ts` |
| `packages/activity/provider.test.ts` | `provider-conformance.ts`, `provider-fixture.ts` |
| `packages/authz/permission/mod.ts` | `evaluation.ts` |
| `packages/capability/effect/mod.ts` | `outbox.ts`, `core.ts` |
| `packages/capability/resource/mod.ts` | `dependencies.ts` |
| `packages/collection/catalog/mod.ts` | `entries.ts` |
| `packages/context/mod.ts` | `waiting.ts`, `core.ts` |
| `packages/context/state/persistent.test.ts` | `persistent-opening.ts`, `persistent-admission.ts`, `persistent-fixture.ts` |
| `packages/context/state/persistent.ts` | `snapshots.ts`, `persistent-core.ts` |
| `packages/format/sitemap/mod.ts` | `namespaces.ts`, `xml.ts`, `bytes.ts`, `content.ts` |
| `packages/http/request/mod.test.ts` | `suite-parsing.ts`, `suite-framing.ts`, `suite-forwarding.ts`, `suite-fixture.ts` |
| `packages/http/response/mod.test.ts` | `suite-headers.ts`, `suite-transport.ts`, `suite-fixture.ts` |
| `packages/input/feedback.ts` | `audio.ts`, `feedback-core.ts` |
| `packages/query/description.ts` | `projection.ts` |
| `packages/query/types.ts` | `parameters.ts` |
| `packages/schema/codec/mod.ts` | `composites.ts` |
| `packages/server/client.test.ts` | `client-envelopes.ts`, `client-ownership.ts`, `client-fixture.ts` |
| `packages/server/endpoint/definition.ts` | `composition.ts`, `construction.ts` |
| `packages/server/endpoint/types.ts` | `handlers.ts` |
| `packages/server/gateway/artifact.ts` | `projection.ts` |
| `packages/server/gateway/compile.ts` | `policies.ts` |
| `packages/server/gateway/mod.test.ts` | `suite-preparation.ts`, `suite-lifecycle.ts`, `suite-cancellation.ts`, `suite-fixture.ts` |
| `packages/server/gateway/runtime.ts` | `forwarding.ts` |
| `packages/server/http/mod.test.ts` | `suite-routing.ts`, `suite-cors.ts` |
| `packages/server/middleware/mod.ts` | `validation.ts` |
| `packages/server/service/compile.ts` | `bindings.ts`, `manifests.ts` |
| `packages/server/service/runtime.ts` | `operation.ts`, `responses.ts` |
| `packages/server/service/types.ts` | `request-types.ts` |
| `packages/storage/queue/postgres.test.ts` | `postgres-migrations.ts`, `postgres-rollback.ts`, `postgres-fixture.ts` |
| `packages/storage/workflow/postgres/inspection.ts` | `history-schema.ts` |
| `packages/worker/process/channel/mod.test.ts` | `suite-requests.ts`, `suite-cancellation.ts`, `suite-fixture.ts` |
| `packages/worker/process/mod.ts` | `startup.ts`, `core.ts` |
| `packages/worker/thread/mod.ts` | `handle.ts`, `factory.ts` |
| `packages/workflow/execution.ts` | `identity.ts`, `policies.ts`, `persistence.ts` |
| `packages/workflow/executor.ts` | `provider-options.ts`, `executor-core.ts` |
| `packages/workflow/instructions.ts` | `operation-identity.ts`, `instruction-options.ts` |
| `packages/workflow/operation.ts` | `iteration.ts` |
| `packages/workflow/scheduler.test.ts` | `scheduler-capacity.ts`, `scheduler-placement.ts`, `scheduler-fixture.ts` |
| `packages/workflow/serve.test.ts` | `serve-capacity.ts`, `serve-progress.ts`, `serve-fixture.ts` |
| `tests/fixtures/hono/contracts/applications.ts` | `applications-encoded-unicode.ts`, `applications-missing-one.ts`, `applications-head-get.ts` |
| `tests/fixtures/hono/contracts/requests.ts` | `requests-query.ts`, `requests-nonform-arraybuffer.ts` |
| `tests/fixtures/hono/contracts/responses.ts` | `responses-text.ts`, `responses-delete-appended.ts`, `responses-array-empty.ts` |
| `tests/fixtures/hono/contracts/routes.ts` | `routes-basic-get.ts`, `routes-regex-short.ts`, `routes-blog-entry.ts`, `routes-duplicate-param-parent.ts`, `routes-trailing-star-429.ts`, `routes-middle-star-539.ts`, `routes-prefix-647.ts`, `routes-regex-sibling.ts`, `routes-same-path.ts`, `routes-capture-1009.ts` |
| `tests/interop/cases/statements.ts` | `statements-values-round-trip.ts`, `statements-transactions.ts` |
| `tests/workflows/continuation.test.ts` | `continuation-rollover.ts`, `continuation-reservations.ts`, `continuation-fixture.ts` |
| `tests/workflows/execution.test.ts` | `execution-cancellation.ts`, `execution-polling.ts`, `execution-fixture.ts` |
| `tests/workflows/fairness.test.ts` | `fairness-claims.ts`, `fairness-routing.ts`, `fairness-fixture.ts` |
| `tests/workflows/operations.test.ts` | `operations-migrations.ts`, `operations-subscriptions.ts`, `operations-retention.ts`, `operations-fixture.ts` |
| `tests/workflows/recovery.test.ts` | `recovery-transactions.ts`, `recovery-receipts.ts`, `recovery-workers.ts`, `recovery-readiness.ts`, `recovery-fixture.ts` |
| `tools/bench/profile/process.ts` | `programs.ts` |
| `tools/bench/profile/startup.ts` | `imports.ts` |
| `packages/pool/mod.ts` | `leases.ts` |
| `packages/workflow/dispatch.ts` | `dispatch-state.ts`, `dispatch-wait.ts` |
| `packages/scheduler/queue/mod.ts` | `ordering.ts`, `ownership.ts` |
| `packages/storage/queue/postgres.ts` | `queue-values.ts`, `session.ts` |
| `packages/storage/workflow/postgres/postgresjs.ts` | `session.ts`, `store-maintenance.ts`, `store-observations.ts`, `store-placement.ts`, `store-decisions.ts` |
