#!/usr/bin/env bash
#MISE description="Export the portable contracts to contracts/ for other languages"
#MISE depends=[]
set -euo pipefail
exec node tools/contracts/export.ts "$@"
