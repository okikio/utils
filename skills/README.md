# Skills for using Utils

Install the skills you need in the repository that uses Utils. Each skill includes its own guides. Add the library
dependencies with your project's package manager.

| Skill | Use it when |
| --- | --- |
| [use-okikio-utils](use-okikio-utils/SKILL.md) | Choosing a package, installing it, or integrating it into an application. |
| [build-okikio-workflows](build-okikio-workflows/SKILL.md) | Designing jobs and durable workflows that recover after a worker restart. |

Declare the skills you want in your project's `mise.toml`. Use `main` once it contains the skills below.
Keep the declarations for the skills you need.

```toml
[skills.use-okikio-utils]
source = "git::https://github.com/okikio/utils.git"
path = "skills/use-okikio-utils"
ref = "main"

[skills.build-okikio-workflows]
source = "git::https://github.com/okikio/utils.git"
path = "skills/build-okikio-workflows"
ref = "main"
```

Run `mise lock`, `mise install --locked`, and `mise skills sync`. Track the declarations and lock in your project.
The lock records the exact commit and content checksum. To advance a skill, run
`MISE_LOCKED=false mise skills upgrade use-okikio-utils`, then `mise skills sync` and review the lockfile change.
See [linting Utils imports](../lint/README.md) for enforcement in Deno and Oxlint.
