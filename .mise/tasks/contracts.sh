#!/usr/bin/env bash
#MISE description="Export the portable contracts to contracts/ and regenerate the Rust types of crates/effect"
#MISE depends=[]
set -euo pipefail
node tools/contracts/export.ts "$@"
# The Rust types are generated from the committed bundle by this task, never by build.rs.
if command -v cargo >/dev/null 2>&1; then
	generated=$(mktemp)
	trap 'rm -f "$generated"' EXIT
	cargo run --quiet --locked -p okikio-contract-gen -- contracts - >"$generated"
	rustfmt --edition 2024 <"$generated" >crates/effect/src/generated.rs
else
	echo "cargo is not installed: crates/effect/src/generated.rs was not regenerated." >&2
fi
