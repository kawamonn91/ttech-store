#!/usr/bin/env bash
# usage: psql-file.sh <db-container> <db-superuser> <sql-file-on-server>
# Runs the file in a single transaction. Any error rolls back everything.
set -euo pipefail
docker exec -i "$1" psql -U "$2" -d postgres -v ON_ERROR_STOP=1 --single-transaction < "$3"
