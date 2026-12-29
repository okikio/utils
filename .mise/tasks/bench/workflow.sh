#!/usr/bin/env bash
#MISE description="Compare cold replay, automatic resume, local steps and DBOS on a disposable PostgreSQL database"
set -euo pipefail
: "${UTILS_TEST_DATABASE_URL:?Set a disposable database URL ending in _test}"
mkdir -p .tmp/artifacts
output=$(mktemp "$PWD/.tmp/artifacts/workflows.XXXXXXXX")
echo "Samples in $output"
for mode in chain crawl; do
  for order in 'cold live local dbos' 'live local dbos cold' 'local dbos cold live' 'dbos cold live local' \
               'dbos local live cold' 'cold dbos local live' 'live cold dbos local' 'local live cold dbos'; do
    for adapter in $order; do
      node bench/workflow/comparison/run.ts "$adapter" "$mode" >> "$output"
    done
  done
done
node bench/workflow/comparison/report.ts "$output"
