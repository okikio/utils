#!/usr/bin/env bash
#MISE description="Measure the fair PostgreSQL workflow claim against the scheduling load scenarios on an explicit disposable database"
#MISE hide=true
#MISE depends=[]
set -euo pipefail
exec node bench/fairness.bench.ts "$@"
