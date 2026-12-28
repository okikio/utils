# Release a tested version to npm and JSR

A release starts with an explanation of a user-visible change. Sampo turns that explanation into package versions and
changelogs. The Release workflow then tests one Git revision before publishing its ESM artifacts to npm and its
TypeScript source to JSR. GitHub records one Utils release after the full npm batch is downloadable and lists the
versions found on JSR.

For example, suppose you fix cancellation in `@okikio/streams`. A changeset is a small file that names the package,
the version change, and the note for users. Add a patch changeset for this fix while it is still in review:

```sh
mise run release:add -- --package npm/@okikio/streams --bump patch --message 'Stop reading when the consumer cancels.'
mise run release
```

Commit the generated file in `.sampo/changesets/` with the fix. The plan previews `main` and is read-only: it shows version changes,
dependent-package changes and changelog entries. Review that output, including changes to the umbrella package.
Choose `minor` for new compatible capabilities and `major` for incompatible public changes. Documentation-only or
private-tool changes do not need an artificial package bump. Sampo has no `none` bump type.

## Run the next stable release

1. Merge the changes and their `.sampo/changesets/` entries into `main`. Run `mise run release` to review the
   proposed package versions, dependency bumps, and changelog. A push that changes the changesets opens or updates
   the `release/versions` PR. If you need to regenerate it, run the Release workflow with `operation=prepare`.
2. Review and merge the version PR, then wait for push CI to pass on the resulting `main` commit. Run the hosted
   validation with the full JSR batch. If `main` advances after validation, validate the new commit before publishing.

   ```sh
   gh workflow run release.yml --repo okikio/utils --ref main \
     -f operation=validate -f channel=latest -f jsr_batch=all
   ```

3. After validation passes, publish from the same `main` revision. Use `jsr_batch=all` explicitly because the workflow
   defaults to the historical six-package bootstrap batch.

   ```sh
   gh workflow run release.yml --repo okikio/utils --ref main \
     -f operation=publish -f channel=latest -f npm_batch=all -f jsr_batch=all
   ```

4. Watch both registry jobs. When the GitHub release appears, fetch its tag with `git fetch origin --tags` if needed.
   Run `mise run release:status -- '<release-tag>'` with the tag shown on the release. The normal result is
   every tagged version downloadable on npm and present on JSR. The GitHub release notes link each verified version.

Sampo and Deno handle package order within each registry. For example, Worker depends on Context, and Context
depends on Telemetry. When all three need new versions, their order is Telemetry, Context, then Worker.
The umbrella `@okikio/utils` comes after the focused packages it needs. npm and JSR can publish concurrently
after the checks. The full batch gives both tools the whole dependency graph. Existing versions are skipped, so
the changesets determine which packages need new versions.

If npm succeeds and JSR still has missing versions, use the tagged backfill procedure below. If both registries are
complete and GitHub's table is stale, run Release with `operation=notes` and the existing `release_tag`.

## Prepare the first public beta

Use the Release workflow on a passing main revision. Select `first-beta` only for the initial launch of all
28 public packages. This replaces the ordinary version proposal. Do not merge a pending stable version proposal.
The internal versions describe development milestones. The first public line starts at zero, so CI keeps the
changeset notes, selects patch increments, and runs Sampo's prerelease and release commands. Sampo moves consumed
changesets to its prerelease history. The version task projects the npm versions to JSR.

Review the generated version PR. Every public package must be `0.0.1-beta` on both registries. Check that the
workspace ranges resolve the beta and the packed manifests name exact dependencies. Check the changelogs, lockfiles,
standalone package imports, JSR dry run and the hosted checks before merging. If preparation fails, correct the
source and start again from main. Do not continue from partially generated files.

After the version PR lands, wait for successful push CI on that exact main commit. Run Release with `validate`
and then `publish` on the same revision. The checkout pins the event commit. The workflow passes the event branch
to Sampo through `SAMPO_RELEASE_BRANCH` because the pinned checkout has a detached HEAD. Select `channel=beta` to publish
the tested npm artifacts with the `beta` distribution tag. Select the same `jsr_batch` for validation and publication.

- Choose `bootstrap` when only the initial names are linked. It publishes collection, dispose, duration, env,
  schema and result together. Each package can install using dependencies in this batch and public JSR packages.
- Choose `first` for the fixed 20-package batch. Verify those package links before selecting it. The batch includes
  collection, dispose, duration, env, schema, sql, result, streams, format, telemetry, and context. These support
  input, pool, scheduler, worker, hash, and runtime.
  The batch also includes capability, http and query. Testers can import these packages directly.
- When the remaining names are linked, choose `all` on the same revision. Deno checks the full workspace and skips
  existing versions. This adds authz, task, workflow, activity, storage, server, hono and finally utils. The umbrella
  imports all 27 focused packages.

For an npm-only beta while JSR package names are unavailable, select `npm_batch=all` and `jsr_batch=none`.
CI still validates the tested npm artifacts and refuses stable versions on the beta channel. Check each published
version and the npm beta tag before sharing an install command. To rehearse the first batch after version preparation, run
`JSR_BATCH=bootstrap mise run release:publish -- --target jsr --check`. The temporary root config keeps the original
imports and compiler options. If an interruption leaves `.deno-beta.jsonc`, inspect it before removing it and retrying.

## From a changeset to a version PR

After changesets reach `main`, the workflow prepares a `release/versions` PR. It runs Sampo's native release command,
then projects the resulting npm versions into the Deno manifests. Review the package changelogs and passing checks
before merging. This PR prepares metadata; it does not publish anything.

```mermaid
flowchart LR
  change[Code and changeset] --> pr[Version and changelog PR]
  pr --> merge[Merge to main]
  merge --> test[Manually run Release: publish]
  test --> gates[Full checks at that revision]
  gates --> npm[Tested ESM artifacts to npm]
  gates --> jsr[TypeScript source to JSR]
  npm --> notes[GitHub release notes]
  jsr -. availability shown in the notes .-> notes
```

To inspect the same preparation locally, use a clean checkout of `main`:

```sh
mise run release
# The following command writes versions and consumes changesets. Review its diff.
mise run release:version
mise run check:packages
```

Read `package.json` for the package name, version, source exports, and npm dependency ranges. Sampo chooses
the next version and writes the changelog. `tools/releases/versions.ts` copies that version to `deno.jsonc`
without changing comments or other fields. If the package names disagree, it stops before writing anything.
Deno still reads JSR imports, compiler settings, and source publishing rules from its own config. Each lockfile
records the dependencies its tool resolves.

## Check the hosted setup without publishing

Select **validate** in the Release workflow on `main`. This is the default manual operation. It runs the full shared
checks and reads repository information with a short-lived GitHub App token. It does not create a version PR, push tags,
upload packages or create GitHub releases. The App requests the same contents and pull-request write permissions that
preparation needs, but the validation job performs only reads. Token creation confirms those permissions can be granted;
it does not prove that a future branch write will pass every repository rule.

This operation must first exist on the hosted revision. Local workflow edits cannot be dispatched from GitHub. A passed
validation run proves the checked revision and App access, but **does not prove registry publication is authorized**.
Registry bindings are separate settings. A package dry run checks contents without testing an authenticated upload.

## Publish the revision that passed the checks

Run the **Release** workflow on `main`, selecting **publish**, after the version PR has merged. Pending changesets and an uncommitted source tree block
publication. For `0.1.0` and later stable versions, select `channel=latest`. Both registry jobs check that the manifest
versions match the selected channel. Use `jsr_batch=all` for the full linked workspace. The smaller batches are for
bootstrap or partial rollout. Both registries run independently after two conditions are met:

- **Recorded evidence.** The latest CI run for a push to `main` on this exact commit must have succeeded. An older
  pass does not count when a newer run on the same commit failed or is still running. A commit that never reached
  `main` by a push has no evidence, so it cannot be published. `mise run release:check -- <full-sha>` uses the GitHub CLI
  with `GITHUB_REPOSITORY` set to the owner and repository. **Validate** runs the same check before publication.
- **This run's checks.** The workflow checks out the triggering revision and calls the full CI workflow and requests tested archives.
  Every selected lane runs again, including the live interoperability matrix. Downloads and Deno compiler state may be reused.

It does not infer readiness from a moving branch tip.

The installed-package job builds and tests the npm candidates, then uploads those exact staged directories. The npm job
downloads them; it does not rebuild. Each source package's `publishConfig.directory` points pnpm at its staged package.
Sampo discovers the source workspace and invokes native pnpm publication. This repository maps `@okikio` to the
public registry, `https://registry.npmjs.org/`, so a scope mapping in a maintainer's own npm settings cannot redirect a
release. Each staged manifest names the public registry and source repository and exports ESM JavaScript and declarations. The JSR job
publishes source at the same revision with Deno's frozen lockfile. Tsdown is not needed to publish JSR subpaths.

For local inspection, these commands perform no upload:

```sh
mise run test:packages
mise run check:jsr
mise run release:publish -- --target npm --check
mise run release:publish -- --target jsr --check
```

The npm dry run requires prepared artifact directories. Publication also requires a Git checkout; ordinary source and
consumer tests can run from a ZIP checkout. See [packaging](./02-packaging.md) for artifact inspection and inference checks.

## Retry packages that can install on their own

If the first missing npm publisher blocks unrelated libraries, dispatch the same release workflow on the tested
`main` revision with `operation=publish` and `npm_batch=independent`. The normal evidence and consumer checks
still run. This mode skips JSR and GitHub releases. Sampo attempts each tested artifact with no internal runtime,
optional or peer dependency in a separate publish plan. The first beta qualifies `collection`, `dispose` and
`duration`. A missing publisher can still reject one package. Read the job summary and check each public
`beta` tag before assuming anything shipped.

To preview without uploading, run `NPM_BATCH=independent node tools/releases/publish.ts --target npm --check`
after building and testing the release candidates. Use a dedicated checkout. The command temporarily narrows
Sampo's package selection in `.sampo/config.toml` and restores the original file when it exits normally or throws.
If the machine stops abruptly, check that file before the next release. After fixing registry permissions, resume
with `npm_batch=all`. Sampo skips versions already published.

## Configure the hosted release identity

Before the first hosted release, the repository owner must configure these external settings:

| Setting | Why it is needed |
| --- | --- |
| `BUMPY_APP_ID` and `BUMPY_APP_PRIVATE_KEY` | A GitHub App installed on this repository with contents and pull-request write access creates the version PR. Its push can trigger ordinary PR checks. |
| `publish` environment | Allow only `main` to reach either registry job. |
| npm trusted publishing | Register owner `okikio`, repository `utils`, workflow `release.yml`, environment `publish`, and allow direct publication for each npm package. The job requests an OIDC token instead of storing a long-lived registry token. |
| JSR scope, packages and GitHub repository association | Permit Deno's GitHub Actions OIDC publication for the package names in the manifests. |
| Branch protection | Require the merge queue and its full Required checks result for the exact merge candidate. A selective PR pass is insufficient. |

The App secret names predate Sampo. They refer to the existing installed App, not to a Bumpy dependency. The existing
workflow used `BUMPY_APP_ID` as the App's **client ID**; keep that input contract when reusing the secret. Do not create
or rotate a private key just to change release tools. Restrict the App installation to the repositories it needs.

For each **existing** npm package, an owner can inspect its trusted-publisher settings and add the binding above. With
npm 11.15 or later, the equivalent command is shown below. This changes registry settings; it does not publish a version.
Check existing bindings first rather than replacing another release identity.

```sh
npm trust list @okikio/streams
npm trust github @okikio/streams --repo okikio/utils --file release.yml --env publish --allow-publish
```

npm requires the package to exist before a trusted publisher can be added. A new name therefore needs an explicitly
authorized first publication before this setup can be completed. Do not treat a missing package as a failed OIDC binding,
or perform a first publication as part of a settings check. For JSR, create the intended package in the scope and link it
to `okikio/utils` in its settings. Check all workspace packages, including newly added ones; one configured package does
not authorize the rest. See [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/),
[the npm trust CLI](https://docs.npmjs.com/cli/v11/commands/npm-trust/), and
[JSR publication settings](https://jsr.io/docs/publishing-packages).

Run `JSR_BATCH=bootstrap node tools/releases/links.ts` after `mise run prepare:node` to check the six bootstrap
packages. Use `first` for the planned 20 or omit the variable to check all 28. The check reads each package
directly so it can find linked names before their first upload. Validation checks the selected links. During publication the JSR
job checks them again before uploading. A missing link stops that job while npm can still proceed. Create any missing names,
review archived names and correct repository links in [the scope](https://jsr.io/@okikio). Check the
[creation quota](https://jsr.io/docs/quotas-and-limits) before scheduling all 28 names. If the lookup fails,
retry validation. A passing check confirms public links only. Each registry still checks publishing permissions.
Complete the first successful npm publish within two days of setting up a trusted publisher or its configuration expires.

The root [package manifest](../../package.json) pins Sampo for npm workspace releases.
Deno publishes the JSR batch separately. A local dry run cannot confirm the hosted workflow's
registry credentials or publishing permissions.

## Recover from a partial release

npm and JSR cannot commit a version atomically. If npm succeeds and JSR fails, the npm version remains published.
Do not edit that version's source, move its tag or reuse its version number for different contents.

Inspect the failed job, correct its external cause, and rerun the failed jobs of the **same workflow run**. Sampo checks
already-published npm versions and Deno skips existing JSR versions. Successful npm tags are pushed even when another
npm package fails. The GitHub release step checks the exact npm versions and their archives. It lists JSR versions
that are available and can proceed when the selected JSR job fails or is skipped.

To backfill an existing release or refresh its generated registry table, run **Release** on `main` with
`operation=notes` and the existing umbrella tag in `release_tag`, such as `@okikio/utils-v0.1.0`. This operation
reads the package manifests from the tag, checks both registries and writes the GitHub record. It leaves registry
versions, Git tags and handwritten GitHub release notes intact.

### Find versions to backfill on JSR

When adding a package, write its [package skill](../../skills/README.md#maintain-the-guides) and run `mise run release:status -- --workspace` after adding its public manifests.
The report uses current package names and versions, including packages that have never appeared in a release tag.
A missing JSR name needs registration and a repository link. An existing linked name with an absent version
needs version preparation and publication. Review the result alongside `mise run release`.
Use the tagged mode below to recover a release already prepared.

For a new JSR name, preview registration for that package after adding its
`package.json` and `deno.jsonc`. Load the management token through the existing
Mise configuration. Replace the example name with the new package and use
`--yes` after reviewing the plan.

```sh
mise exec -- npx --yes fledgling@1.3.1 jsr '@okikio/new-package' --dry-run --skip-manifest --repo okikio/utils
```

Run `mise run check:packages` for the manifest and export contract.
Follow the [consumer skill procedure](../../skills/README.md#maintain-the-guides) to write
the package skill, link the umbrella guide and check its runnable example.

From the Utils checkout, run the registry report. It reads the exact versions from the highest local release tag
reachable from the current checkout. Pass a tag to inspect a specific release. Fetch tags if the release you need is
missing locally.

```sh
mise run release:status
mise run release:status -- '@okikio/utils-v0.2.0'
```

The report verifies public npm metadata and tarball availability, then reads JSR version metadata and each package's
repository link. A registered name with a missing version needs a source upload. A missing name needs to be created
and linked first. The rolling creation quota applies to new names. A yanked version already exists and requires a
separate review. The command exits successfully after a complete report, including one with known gaps. It exits
with code 2 when it cannot select a release or verify every lookup.

When the npm release is available and the JSR names are linked, the report prints the tagged `jsr-check` and
`jsr-backfill` commands. Run the rehearsal first and review any previous upload failures before retrying. JSR
validates the uploaded dependency graph on its server, even after a dry run passes. If fixing that graph changes
package contents, prepare a new version from the fix.

The initial `0.1.0` rollout started with six packages while the remaining names could be created and linked.
Use `mise run release:status -- '@okikio/utils-v0.1.0'` for today's status of that tag. Both workflow operations
use the tagged manifests and lockfile, so `main` can advance while JSR catches up. Deno skips versions that already
exist on JSR, and the backfill updates the GitHub release notes after publication. Keep the failed run and registry
receipts for comparison. See [JSR quotas](https://jsr.io/docs/quotas-and-limits) and
[repository linking](https://jsr.io/docs/packages#linked-github-repository).

### Maintain the JSR package pages

Each package's `package.json` description tells a reader what they can do with that package. Its `README.md` gives
installation commands, a first example, and guidance on choosing an entry point. Use absolute repository links for
shared guides outside the package so readers can follow them from JSR.

Utils targets Deno, Node, Bun, browsers, and Cloudflare Workers. The package badges describe the portable API.
Host adapters still need their own APIs and permissions. For example, opening the Telemetry Node adapter also
requires the Node-compatible OpenTelemetry SDK. Its Deno manifest maps the same optional npm dependencies to
fully qualified `npm:` imports so JSR can resolve the uploaded source.

To sync descriptions and runtime flags for the existing names, load a full-access `JSR_TOKEN` through the gitignored
`.env.local`, then preview the Fledgling plan. Replace `--dry-run` with `--yes` to apply it.

```sh
mise exec -- npx --yes fledgling@1.3.1 jsr '@okikio/*' --dry-run --skip-manifest --skip-link --repo okikio/utils
```

Set **Readme Source** to **Readme** in each JSR package's settings. Fledgling syncs descriptions and compatibility.
The README that JSR displays comes from the published package version.

Upstream contracts: [Sampo CLI and release flow](https://github.com/bruits/sampo/blob/main/crates/sampo/README.md),
[pnpm publication directory](https://github.com/pnpm/pnpm/blob/main/pnpm/docs/package_json.md),
[Deno publishing](https://docs.deno.com/runtime/reference/cli/publish/).

## Mirror an npm release to GitHub Packages

A full **Release** publish copies the npm archives to GitHub Packages after npm confirms the downloads.
To mirror an existing release, run **Release** on `main` with `operation=github-backfill` and
`release_tag=@okikio/utils-v0.1.1`. The tag selects every public package and version. CI checks the public
npm SHA-512 before uploading and downloads each GitHub archive to verify it against the same checksum.
Retry the mirror after a partial failure. CI verifies versions that already exist and uploads the missing ones.

GitHub Packages controls access separately from public npm. CI uses its repository token. For local
installs, authenticate to `npm.pkg.github.com` with a GitHub classic token that can read the packages.
Keep npmjs.org as the default registry and route `@okikio` to `https://npm.pkg.github.com/` in the consuming
project. Utils also uses `@okikio/observables` from public npm. If your scope mapping sends that request to
GitHub Packages, pin it in the consuming project's npm overrides to the public archive
`https://registry.npmjs.org/@okikio/observables/-/observables-1.4.0.tgz` for the 0.1.1 release.
