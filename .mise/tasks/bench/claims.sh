#!/usr/bin/env bash
#MISE description="Compare single and batched claims with a reviewed BASE revision"
#MISE sources=["packages/storage/workflow/postgres/**/*", "packages/workflow/serve.ts", "packages/workflow/serve/**/*", "bench/claim.bench.ts", "tools/bench/claim.ts", ".mise/tasks/bench/claims.sh", ".mise/tasks/db/fixture.sh", "!@gitignore"]
#MISE outputs=[]
set -euo pipefail
mkdir -p .tmp/artifacts
reports=$(mktemp -d "$PWD/.tmp/artifacts/claim.XXXXXXXX")
base=$(mktemp -d "$PWD/.tmp/claim-base.XXXXXXXX")
git worktree add --detach "$base" "${BASE:-HEAD~1}"
trap 'git worktree remove --force "$base"' EXIT
(
  cd "$base"
  if [[ ${GITHUB_ACTIONS:-} == true ]]; then mise trust --quiet; fi
  mise run prepare:node
)
for batch in 1 16; do
  output="$reports/batch-$batch"
  mise run bench:claim -- "$output" --source-root . --label candidate --source-root "$base" --label base \
    --jobs 400 --hosts 1,8,32 --topology flat,shared,split --samples 3 --batch "$batch"
  if [[ -n ${GITHUB_STEP_SUMMARY:-} ]]; then cat "$output/report.md" >> "$GITHUB_STEP_SUMMARY"; fi
done
