#!/usr/bin/env bash
#MISE description="Measure scheduling fairness on the selected database"
set -euo pipefail
mkdir -p .tmp/artifacts/claim
mise run --quiet bench:fairness | tee .tmp/artifacts/claim/fairness.json
