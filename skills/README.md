# Skills for using Utils

Install the skills you need in the repository that uses Utils. Each skill includes its own guides. Add the library
dependencies with your project's package manager.

| Skill | Use it when |
| --- | --- |
| [use-okikio-utils](use-okikio-utils/SKILL.md) | Choosing a package, installing it, or integrating it into an application. |
| [build-okikio-workflows](build-okikio-workflows/SKILL.md) | Designing jobs and durable workflows that recover after a worker restart. |
| [report-measured-usage](../packages/capability/skills/report-measured-usage/SKILL.md) | Recording usage, preserving incomplete data, or explaining a report. |
| [develop-okikio-utils](develop-okikio-utils/SKILL.md) | Changing an API, documenting a package, or verifying a cross-runtime port. |
| [build-okikio-actors](build-okikio-actors/SKILL.md) | Queuing work, recovering a lost reply, or coordinating actor partitions. |
| [compose-okikio-utils](compose-okikio-utils/SKILL.md) | Choosing packages and submodules that together own an application operation. |

Declare the skills you want in the `mise.toml` of the project that uses Utils. For contributors working on Utils
itself, the [contributor setup](../tools/README.md#install-the-contributor-skills-and-lint-rules) links the local copies.
Use Mise 2026.12.8 or newer and merge the settings into your existing config. This example pins the reviewed
[`0.1.0` release revision](https://github.com/okikio/utils/commit/d6c9896ea6a0a3db3d74274f711076b60226d292).

```toml
[settings]
experimental = true
lockfile = true

[settings.skills]
dirs = [".agents/skills", ".claude/skills"]

[skills.use-okikio-utils]
source = "git::https://github.com/okikio/utils.git"
path = "skills/use-okikio-utils"
ref = "d6c9896ea6a0a3db3d74274f711076b60226d292"

[skills.build-okikio-workflows]
source = "git::https://github.com/okikio/utils.git"
path = "skills/build-okikio-workflows"
ref = "d6c9896ea6a0a3db3d74274f711076b60226d292"
```

After reviewing the config, run `mise trust` and `MISE_SKILLS_FETCH=true mise lock`. Track the declarations and
generated lock in your project. The lock records the exact commit and content checksum. From a fresh checkout,
review and trust the config, then run `MISE_SKILLS_FETCH=true mise install --locked` and `mise skills sync`.
Open a new agent session to load the linked skills.

To advance a skill, change its `ref` to a reviewed commit containing that skill. Run
`MISE_SKILLS_FETCH=true MISE_LOCKED=false mise lock`, review the lockfile change, and repeat the locked install and sync.
See [linting Utils imports](../lint/README.md) for enforcement in Deno and Oxlint.
