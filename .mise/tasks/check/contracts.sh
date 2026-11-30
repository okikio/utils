#!/usr/bin/env bash
#MISE description="Check that contracts/ is current and has no breaking change against a base revision (--base, or the pull request base)"
#MISE hide=true
#MISE depends=[]
set -euo pipefail
exec node tools/contracts/check.ts "$@"
