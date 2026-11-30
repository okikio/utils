#!/usr/bin/env bash
#MISE description="Measure concurrent PostgreSQL workflow claims against an explicit disposable database"
#MISE hide=true
#MISE depends=["prepare:node"]
set -euo pipefail
exec deno run --frozen -A tools/bench/claim.ts "$@"
