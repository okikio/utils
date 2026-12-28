#!/usr/bin/env bash
#MISE description="Lint authored TypeScript and JavaScript"
#MISE alias="check:lint"
#MISE depends=["setup:lint"]
set -euo pipefail
deno lint "$@"
oxlint --config lint/oxlint.json --ignore-pattern ".agents/skills/**" --ignore-pattern ".agents/work-standard/**" "$@"
if (( $# == 0 )); then
	node --test "lint/*.test.mjs"
fi
