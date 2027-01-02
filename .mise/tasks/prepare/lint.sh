#!/usr/bin/env bash
#MISE description="Install the shared lint rules from the locked work standard"
#MISE sources=["mise.lock", ".mise/tasks/prepare/lint.sh"]
#MISE outputs=[".tmp/engineering-lint/plugin.ts"]
set -euo pipefail
# Keep lint independent of agent installation. Git verifies the fetched tree
# against the same commit that Mise locked for the work standard.
revision=$(yq -p toml -o yaml -r '.skills."work-standard"[0].commit' mise.lock)
[[ "$revision" =~ ^[0-9a-f]{40}$ ]]
mkdir -p .tmp
stage=$(mktemp -d .tmp/lint.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
git init --quiet --bare "$stage/source"
git -C "$stage/source" fetch --quiet --no-tags --depth=1 https://github.com/okikio/skills.git "$revision"
test "$(git -C "$stage/source" rev-parse 'FETCH_HEAD^{commit}')" = "$revision"
mkdir "$stage/rules"
git -C "$stage/source" archive "$revision:standard/lint" | tar -xf - -C "$stage/rules"
test -f "$stage/rules/plugin.ts"
if [[ -d .tmp/engineering-lint ]]; then mv .tmp/engineering-lint "$stage/previous"; fi
mv "$stage/rules" .tmp/engineering-lint
