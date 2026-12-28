#!/usr/bin/env bash
#MISE description="Propose pending package versions from the release runner"
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_REF:-} == refs/heads/main ]] || exit 1
git config user.name 'utils-release[bot]'
git config user.email 'utils-release[bot]@users.noreply.github.com'
git switch -C release/versions
git add .sampo packages pnpm-lock.yaml deno.lock
git diff --cached --check
if git diff --cached --quiet; then exit 0; fi
git commit -m 'chore(release): prepare package versions'
gh auth setup-git
git push --force-with-lease origin release/versions
# A lookup by branch alone can return a previous release after it merged.
open=$(gh api "repos/$GITHUB_REPOSITORY/pulls?state=open&base=main&head=${GITHUB_REPOSITORY_OWNER}:release/versions" --jq 'length')
if [[ "$open" == 0 ]]; then
  gh pr create --base main --head release/versions --title 'Prepare Utils release' --body 'Sampo consumed the pending changesets and wrote package versions and changelogs. JSR versions are projected from the same npm manifests. Review the changelogs and passing consumer checks before merging. Publication is a separate manual Release workflow operation.'
fi
