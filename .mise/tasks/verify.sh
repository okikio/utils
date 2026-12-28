#!/usr/bin/env bash
#MISE description="Check source, portable runtimes, examples and installed consumers"
#USAGE flag "--fresh" help="Ignore successful checks in the local Mise cache"
#USAGE flag "--full" help="Include browser installation, Rust rebuild, Docker recovery and the SQL interoperability suite"
set -euo pipefail
# Keep resource-heavy suites sequential and report all failed groups.
failed=()
options=(--continue-on-error)
if [[ -n "${usage_fresh:-}" ]]; then options+=(--force --task-cache off); fi
verify_group() {
  mise run "${options[@]}" "$@" || failed+=("$*")
}
if [[ -n "${usage_full:-}" ]]; then
  verify_group lint
  verify_group check:source
else
  verify_group check
fi
for runtime in deno node bun; do
  verify_group "verify:$runtime"
done
verify_group verify:docs
if [[ -n "${usage_full:-}" ]]; then
  for task in verify:rust verify:browser verify:packages verify:postgres verify:containers test:interop; do
    verify_group "$task"
  done
else
  verify_group test:packages
fi
if (( ${#failed[@]} )); then
  printf 'Failed group: %s\n' "${failed[@]}" >&2
  exit 1
fi
