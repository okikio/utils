#!/usr/bin/env bash
#MISE description="Check that contracts/ matches a fresh export of the contract catalog"
#MISE hide=true
#MISE depends=[]
set -euo pipefail
exec node tools/contracts/check.ts
