#!/usr/bin/env bash
#MISE description="Validate the GitHub Actions workflows and local actions"
#MISE hide=true
#MISE depends=[]
# jactionlint (jdx's actionlint fork) checks workflow syntax, expressions, job
# dependencies, token permissions and script injection, and runs shellcheck on
# each run step. Mise installs both pinned releases on first use, so
# contributors who never touch workflows do not install them.
set -euo pipefail
# Check tracked and new workflow files. Ignored downloads in .tmp can contain their own composite actions.
if (( $# == 0 )); then
	while IFS= read -r -d '' file; do
		[[ -f "$file" ]] && set -- "$@" "$file"
	done < <(git ls-files -co --exclude-standard -z -- '.github/workflows/*.yml' '.github/workflows/*.yaml' \
		'action.yml' 'action.yaml' '*/action.yml' '*/action.yaml' '.github/dependabot.yml' '.github/dependabot.yaml' \
		'.github/workflows/actions.lock')
fi

exec mise exec aqua:jdx/jactionlint@2.6.0 aqua:koalaman/shellcheck@0.11.0 -- jactionlint "$@"
