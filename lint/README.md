# Lint Utils source

Run `mise run prepare` to restore the locked lint package
before running `mise run check:lint`. To inspect each engine separately, run `deno lint` and
`oxlint --config lint/oxlint.json` from the repository root. Both accept a file or directory.

| Rule | How to resolve it |
| --- | --- |
| `okikio-utils/public-imports` | Replace an internal source filename with the package’s declared public entrypoint. |
| `okikio-utils/portable-test` | Use a portable API in a shared test. Put cases that require Deno in the suite that owns that host. |
| `okikio/portable-test` | Use `node:test`, and remove `test.only`. |
| `okikio/no-skill-import` | Use a project dependency for application code. |
| `okikio/export-docs` | Explain each publicly exported local declaration in an attached TSDoc comment. |
| `okikio/file-size` | Split a file above 500 lines by responsibility. |
| `okikio/benchmark-only` | Move an assertion or a `--check` mode out of a `*.bench.*` file and into a test. |
| `okikio/plain-bench` | Register each operation once. Use [Mitata arguments](../docs/benchmarks/01-running.md#vary-the-input-without-changing-the-operation) for sizes and paired inputs. |
| `okikio/kept-result` | Give the result of a synchronous benchmark to `do_not_optimize`. |
| `okikio/blind-equal` | Compare the text of a `Temporal` value. `toEqual` calls any two of them equal. |

The other rules that are on have no exception in Utils: names, enums, imports with a version, comments and modules
that do work when they are imported. The [rule page](https://github.com/okikio/skills/blob/main/standard/references/tools/lint.md)
explains each one.

## Rules that are not on yet

`deno.jsonc` lists them below `lint.rules.exclude`, and a test keeps that list equal to `lint/oxlint.json`.

| Rule | Findings on 2026-12-25 | What it needs |
| --- | ---: | --- |
| `compact`, `named-types`, `guard` | 994 | `--fix` does all of it. Run it in a change of its own, after the open pull requests merge |
| `root-import` | 91 | Named mappings such as `#src/*`, because Bun does not read `#/*` |
| `no-program` | 96 | The tools that start programs become Mise tasks |
| `delay` | 56 | Waits that take a signal, most of them in tests |
| `useful-docs`, `package-url`, `package-import` | 92 | A decision for each one |
| `file-name`, `folder-prefix`, `typescript` | 31 | New names, and TypeScript for the files in this folder |
| `std-expect` | 28 | Tests that still use `node:assert` |

Both engines load `lint/engineering.mjs`. It keeps the rules already locked in `package.json` and adds
only `plain-bench` from [Skills PR 29](https://github.com/okikio/skills/pull/29). The newer plugin also
changes how existing rules check names and SQL. Adopt those changes separately, then remove the
adapter and the old dependency together.

`mise run prepare:lint` extracts `standard/lint` from the revision in `mise.lock` before
`mise run check:lint`. This works without installing agent guidance. After the Skills stack lands,
set `skills.work-standard.ref` to `main`, run `MISE_LOCKED=false mise lock --bump --minimum-release-age 0s`,
review the lock diff and run `mise run check:lint`.

Run `mise run check:lint` to test both engines at the 500-line boundary.
Comment presence is mechanical. Review the explanation against the actual contract.

The portable-test rule uses the runner's test classification. A Deno-only test may use Deno APIs, and a portable test
may refer to Deno types that are erased at runtime. The inventory check still verifies that each test file registers
behavior in the expected suite.

## Reuse the Utils import rule in another project

Use this rule alongside your existing lint rules. It catches explicit JavaScript and TypeScript filenames in
imports and reexports from six Utils packages used by the consumer guides: Context, Duration, Format, Storage,
Utils, and Workflow. It checks literal dynamic imports too. For example, change
`@okikio/format/csv/mod.ts` to `@okikio/format/csv`. Both engines can fix this exact path with `--fix`. Other paths require review. Type-check against the installed release to check that a
chosen public export actually exists.

Copy the rule module and the adapter you use from a reviewed Utils commit into your project's lint directory.
The adapters share one rule and can be used independently.

For Deno, add `"./lint/deno.mjs"` to `lint.plugins` in the project config and run `deno lint`.
Use the npm Oxlint distribution to run the JavaScript adapter. Add `"./lint/oxlint.mjs"` to `jsPlugins` and set
`"okikio-utils/public-imports": "error"`.
Paths are relative to the linter configuration. The shared engineering rules are separate from this adapter.
