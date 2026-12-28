#!/usr/bin/env bash
#MISE description="Push successful npm tags from the release runner"
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${GITHUB_REF:-} == refs/heads/main ]] || exit 1
gh auth setup-git
git push origin --tags
