#!/usr/bin/env bash
#MISE description="Require the latest main push CI run for this exact release commit to have passed"
set -euo pipefail
revision=${1:?Pass a full release commit SHA}
[[ $revision =~ ^[a-f0-9]{40}$ ]] || exit 2
gh run list --repo "${GITHUB_REPOSITORY:?}" --workflow ci.yml --branch main --event push \
  --commit "$revision" --limit 1 --json headSha,status,conclusion,url |
  jq -er --arg sha "$revision" '.[0] | if .headSha == $sha and .status == "completed" and .conclusion == "success"
    then .url else error("No passing latest main push for " + $sha) end'
