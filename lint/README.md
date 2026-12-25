# Lint Utils source

Run `mise run prepare` to restore the locked lint package
before running `mise run check:lint`. To inspect each engine separately, run `deno lint` and
`oxlint --config lint/oxlint.json` from the repository root. Both accept a file or directory.

| Rule | How to resolve it |
| --- | --- |
| `okikio-utils/public-imports` | Replace an internal source filename with the package’s declared public entrypoint. |
| `okikio-utils/portable-test` | Use a portable API in a shared test. Put cases that require Deno in the suite that owns that host. |
| `okikio/no-skill-import` | Use a project dependency for application code. |
| `okikio/export-docs` | Explain each publicly exported local declaration in an attached TSDoc comment. |
| `okikio/file-size` | Split a file above 500 lines by responsibility. |
| `okikio/benchmark-only` | Move an assertion or a `--check` mode out of a `*.bench.*` file and into a test. |

Both engines load the same npm archive from the root development dependencies.
To update it, pack the reviewed Skills repository's `lint/` package with `npm pack`,
replace the archive and version in this project and refresh the pnpm lock.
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
