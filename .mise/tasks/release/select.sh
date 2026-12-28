#!/usr/bin/env bash
#MISE description="Verify an existing tag against main and check out its source in the release runner"
set -euo pipefail
if [[ ${GITHUB_ACTIONS:-} != true || ${GITHUB_REF:-} != refs/heads/main ]]; then exit 1; fi
if [[ ! $RELEASE_TAG =~ ^@okikio/utils-v[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9.-]+)?$ ]]; then
  echo "Select an existing @okikio/utils version tag." >&2
  exit 1
fi
revision=$(git rev-parse --verify "refs/tags/${RELEASE_TAG}^{commit}")
git merge-base --is-ancestor "$revision" HEAD
version=$(git show "$revision:packages/utils/package.json" | jq -er .version)
test "$RELEASE_TAG" = "@okikio/utils-v$version"
mise run release:check -- "$revision"
git switch --detach "$revision"
