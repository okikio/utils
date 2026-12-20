# Find the guidance after installing it

Run `mise run prepare:skills` using the project's pinned Mise setup. Mise fetches
the catalog from the locked install commit, then links its individual skills
into `.agents/skills` and `.claude/skills`. The relative links beside those
skills give you the shared [guides](guides), [references](references),
[handbook](handbook) and [playbook](playbooks/playbook.md) from the same catalog.

The `.agents/lint` link opens the repository's [lint configuration](lint/README.md).
The project installs and runs lint through its locked dependencies and check
tasks. Mise skill sync owns the skill links. Git owns the other relative links,
so a fresh checkout uses the same paths without copying the shared guides.

For a CSV or JSONL import, open the Format skill under `.agents/skills`. Follow
its example to parse and validate a split record, then use the repository checks
if you change the example.
