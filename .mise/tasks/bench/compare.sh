#!/usr/bin/env bash
#MISE description="Compare six fresh counterbalanced HTTP parity measurements"
#MISE hide=true
#MISE depends=["prepare:challengers"]
set -euo pipefail
exec deno run --frozen -A tools/bench/parity.ts "$@"
