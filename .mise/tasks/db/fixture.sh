#!/usr/bin/env bash
#MISE description="Give one command an isolated PostgreSQL fixture and remove it on exit"
set -euo pipefail
if (($# == 0)); then echo 'Pass the command to run after --' >&2; exit 2; fi
image=$(node --input-type=module -e 'import { Postgres } from "./tests/fixtures/images.ts"; console.log(Postgres)')
container=$(docker run --detach --publish 127.0.0.1::5432 \
  --env POSTGRES_USER=fixture --env POSTGRES_PASSWORD=fixture --env POSTGRES_DB=utils_test \
  --health-cmd 'pg_isready -h 127.0.0.1 -U fixture -d utils_test' --health-interval 1s --health-retries 60 \
  "$image" -c max_connections=200)
trap 'docker rm --force "$container" >/dev/null' EXIT
for _ in {1..60}; do
  if [[ $(docker inspect --format '{{.State.Health.Status}}' "$container") == healthy ]]; then
    address=$(docker port "$container" 5432/tcp)
    UTILS_TEST_DATABASE_URL="postgres://fixture:fixture@$address/utils_test" "$@"
    exit 0
  fi
  sleep 1
done
docker logs "$container" >&2
echo 'PostgreSQL did not become ready in 60 seconds.' >&2
exit 1
