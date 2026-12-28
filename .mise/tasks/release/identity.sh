#!/usr/bin/env bash
#MISE description="Check repository access for the release app"
set -euo pipefail
gh api "repos/$REPOSITORY" --jq '{full_name, permissions}'
gh api "repos/$REPOSITORY/pulls?state=open&per_page=1" --jq 'length'
