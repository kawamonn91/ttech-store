#!/usr/bin/env bash
# usage: psql-query.sh <db-container> <db-superuser>   (SQL is read from stdin)
# Prints rows as unaligned text without headers.
set -euo pipefail
sql="$(cat | tr -d '\r')"
docker exec -i "$1" psql -U "$2" -d postgres -v ON_ERROR_STOP=1 -tA -c "$sql"
