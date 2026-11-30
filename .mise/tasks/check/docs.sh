#!/usr/bin/env bash
#MISE description="Check the TSDoc of every public export with deno doc --lint"
#MISE hide=true
#MISE depends=[]
set -euo pipefail
exec deno run --frozen --allow-read --allow-env --allow-run=deno tools/packages/docs.ts "$@"
