#!/usr/bin/env bash
#MISE description="Set the Git identity for annotated release tags"
set -euo pipefail
git config user.name 'utils-release[bot]'
git config user.email 'utils-release[bot]@users.noreply.github.com'
