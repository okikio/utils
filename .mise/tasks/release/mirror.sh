#!/usr/bin/env bash
#MISE description="Mirror the selected release to GitHub Packages"
set -euo pipefail
if [[ "$OPERATION" == publish ]]; then
  version=$(node -p "require('./packages/utils/package.json').version")
  RELEASE_TAG="@okikio/utils-v$version"
fi
node tools/releases/mirror.ts "$RELEASE_TAG"
