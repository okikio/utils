# Find the guidance after installing it

Run `mise run prepare:skills` using the project's pinned Mise setup. Mise fetches
the catalog from the locked install commit, then links its individual skills
into `.agents/skills` and `.claude/skills`. The relative links beside those
skills give you the shared [guides](guides), [references](references),
[handbook](handbook) and [playbook](playbooks/playbook.md) from the same catalog.

The `.agents/lint` link opens the repository's [lint configuration](lint/README.md).
The project installs and runs lint through its locked dependencies and check
tasks. Mise owns the skill links. The setup task creates the resource links
after fetching the catalog, so an archive of the repository also works when
Mise skills have not been installed yet. Setup preserves an existing path owned
by the caller.

For a CSV or JSONL import, open the Format skill under `.agents/skills`. Follow
its example to parse and validate a split record, then use the repository checks
if you change the example.
