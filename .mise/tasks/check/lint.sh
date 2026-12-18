#!/usr/bin/env bash
#MISE description="Lint authored TypeScript and JavaScript"
#MISE alias="lint"
#MISE depends=[]
set -euo pipefail
deno lint "$@"
oxlint --config lint/oxlint.json "$@"
if (( $# == 0 )); then
	node --test lint/engineering.test.mjs
fi
