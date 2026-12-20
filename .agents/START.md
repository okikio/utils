# Start with Utils guidance

Read the [Utils profile](README.md) for repository-specific workflow and ownership.

From a fresh checkout, review `mise.toml`, then run `mise trust` and `mise run prepare:skills` from the Utils root. Open
a new agent session after setup so it can discover the links. The [setup instructions][setup] explain the catalog
source, local skills, and how to diagnose a missing link.

- Follow the bundled [shared START.md](skills/plan-changes/references/shared/START.md) to select a contributor skill.
- Use [GUIDANCE.md](skills/plan-changes/references/shared/GUIDANCE.md) to find the handbook and references.
- The [CLI audit guide](skills/build-clis/references/shared/guides/cli-guidelines-audit-and-expansion.md) and
  [diagram guide](skills/write-docs/references/shared/references/diagrams.md) are in their owning skill bundles.
- For package choices and integration patterns, start with [use-okikio-utils](skills/use-okikio-utils/SKILL.md).
- For durable workflow design and recovery, start with [build-okikio-workflows](skills/build-okikio-workflows/SKILL.md).

[setup]: ../tools/README.md#install-the-contributor-skills-and-lint-rules
