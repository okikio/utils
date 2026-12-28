#!/usr/bin/env bash
#MISE description="Record the verified release and JSR availability"
set -euo pipefail
if [[ "$OPERATION" == notes || "$OPERATION" == jsr-backfill ]]; then
  : "${RELEASE_TAG:?Select an existing Utils tag for the notes operation}"
  node tools/releases/github.ts "$RELEASE_TAG"
else
  node tools/releases/github.ts
fi
