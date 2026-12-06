#!/usr/bin/env bash
# usage: dump-schema.sh <db-container> <db-superuser>
# Prints the schema (no data, no owners) of the application schemas.
set -euo pipefail
docker exec "$1" pg_dump -U "$2" -d postgres --schema-only --no-owner -n public -n private -n ops
