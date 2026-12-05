#!/usr/bin/env bash
# usage: restore-db.sh <db-container> <db-superuser> <dump-file-on-server>
# Restores only the application schemas. Auth/storage schemas are left as they are.
set -euo pipefail
docker cp "$3" "$1:/tmp/restore.dump"
docker exec "$1" pg_restore -U "$2" -d postgres --clean --if-exists -n public -n private -n ops /tmp/restore.dump
docker exec "$1" rm -f /tmp/restore.dump
