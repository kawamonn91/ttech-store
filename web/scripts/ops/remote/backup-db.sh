#!/usr/bin/env bash
# usage: backup-db.sh <db-container> <db-superuser> <label>
# Dumps the whole database (custom format), keeps it under ~/ttech-backups, prints the path.
set -euo pipefail
container="$1"; superuser="$2"; label="$3"
ts="$(date -u +%Y%m%dT%H%M%SZ)"
dir="$HOME/ttech-backups"
mkdir -p "$dir"
file="$ts-$label.dump"
docker exec "$container" pg_dump -U "$superuser" -d postgres -Fc -f "/tmp/$file"
docker cp "$container:/tmp/$file" "$dir/$file"
docker exec "$container" rm -f "/tmp/$file"
docker exec -i "$container" pg_restore --list < "$dir/$file" > /dev/null
echo "$dir/$file"
