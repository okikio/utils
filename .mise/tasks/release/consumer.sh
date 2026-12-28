#!/usr/bin/env bash
#MISE description="Test the GitHub Packages release in a clean project"
set -euo pipefail
if [[ "$OPERATION" == publish ]]; then
  version=$(node -p "require('./packages/utils/package.json').version")
else
  version=${RELEASE_TAG#@okikio/utils-v}
fi
consumer=$(mktemp -d)
trap 'rm -rf -- "$consumer"' EXIT
cd "$consumer"
cat > .npmrc <<'NPMRC'
registry=https://registry.npmjs.org/
@okikio:registry=https://npm.pkg.github.com/
@jsr:registry=https://npm.jsr.io/
//npm.pkg.github.com/:_authToken=${NODE_AUTH_TOKEN}
NPMRC
cat > package.json <<'PACKAGE'
{
  "name": "utils-github-packages-check",
  "private": true,
  "overrides": {
    "@okikio/observables": "https://registry.npmjs.org/@okikio/observables/-/observables-1.4.0.tgz"
  }
}
PACKAGE
npm pkg set "dependencies.@okikio/utils=$version"
npm install --package-lock-only --ignore-scripts --no-audit --no-fund
npm ci --ignore-scripts --no-audit --no-fund
node --input-type=module -e 'import "@okikio/result/fault"; import "@okikio/workflow/actors";'
