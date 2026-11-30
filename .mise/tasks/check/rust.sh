#!/usr/bin/env bash
#MISE description="Check formatting and lints of the hash Rust workspace"
#MISE hide=true
#MISE depends=[]
set -euo pipefail
exec node tools/packages/wasm/mod.ts --lint
