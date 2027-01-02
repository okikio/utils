# Start with Utils guidance

Read the [Utils profile](README.md) for repository-specific workflow and ownership.

From a fresh checkout, review `mise.toml`, then run `mise trust` and `mise run prepare:skills` from the Utils root. Open
a new agent session after setup so it can discover the links. The [setup instructions][setup] explain the catalog
source, local skills, and how to diagnose a missing link.

- Follow the bundled [shared START.md](skills/plan-changes/references/shared/START.md) to select a contributor skill.
- Use [GUIDANCE.md](skills/plan-changes/references/shared/GUIDANCE.md) to find the handbook and references.
- The [CLI audit guide](skills/build-clis/references/shared/guides/cli-guidelines-audit-and-expansion.md) and
  [diagram guide](skills/write-docs/references/shared/references/diagrams.md) are in their owning skill bundles.
- Start with the [package directory](../docs/01-packages.md) and the [workflow guide](../docs/workflows/README.md).
- For changes to a package, read [Develop Utils](../skills/develop-okikio-utils/SKILL.md).

[setup]: ../tools/README.md#install-the-contributor-skills-and-lint-rules
