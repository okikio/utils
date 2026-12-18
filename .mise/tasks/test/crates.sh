#!/usr/bin/env bash
#MISE description="Format-check, lint and test the contract crates of the root Cargo workspace"
#MISE hide=true
#MISE depends=[]
set -euo pipefail
cargo fmt --all --check
cargo clippy --workspace --all-targets --all-features --locked -- -D warnings
cargo test --workspace --all-features --locked
