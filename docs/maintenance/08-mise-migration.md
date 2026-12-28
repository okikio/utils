# Choose a Mise task and check a merge candidate

After reviewing the checkout, run `mise trust`, `mise install --locked` and `mise run setup`.
Run `mise tasks ls --all` for the available tasks. A package owns its source tests and benchmarks.
The repository owns checks that combine packages, start external services or install release archives.

## Check one change

For a change to HTTP, use these commands from the root.

```sh
mise run lint:code -- packages/http
pnpm --filter ./packages/http run test:node
pnpm --filter '...{./packages/http}' --no-sort run check
mise run test:docs
```

The third command checks HTTP and its consumers. Keep test dependencies in their owners' manifests
so pnpm finds the right consumers. For public API changes, also run `mise run check:source` and
`mise run verify:packages`. The latter installs browser prerequisites and exercises the built archives.

## Check the branch

Run `mise run verify` locally. Use `mise run verify --full` for the full suite on a Docker host with browser prerequisites. For individual jobs and external resources use the
[CI task table](../../tools/README.md#reproduce-a-ci-job-locally). Resolve the first failing task and
repeat it directly. A successful filtered test covers only the selected files and host.

Push the complete branch chain and mark the tip ready. After three quiet minutes, GitHub runs the
[affected checks](../../tools/README.md#check-a-stack) for the combined change. Dispatch **CI** to check
any branch in full. Check the exact revision after a rebase. Follow the
[release guide](03-releases.md) for publication and recovery.
