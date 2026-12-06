#!/usr/bin/env bash
# usage: new-db-up.sh <deploy-dir> <postgres-major>   (superuser password comes from stdin)
# Starts a plain PostgreSQL container for the store on 127.0.0.1:54330, data in a named volume.
set -euo pipefail
dir="$1/db-prod"; major="$2"
password="$(cat | tr -d '\r\n')"
mkdir -p "$dir"
umask 077
printf 'POSTGRES_PASSWORD=%s\n' "$password" > "$dir/postgres.env"
cat > "$dir/compose.yml" <<YAML
services:
  db:
    image: postgres:$major
    container_name: ttech-db
    restart: unless-stopped
    ports:
      - "127.0.0.1:54330:5432"
    env_file: postgres.env
    volumes:
      - ttech-pg-data:/var/lib/postgresql/data
volumes:
  ttech-pg-data: {}
YAML
cd "$dir"
docker compose up -d --wait
# the container is "up" before PostgreSQL finishes its first start; wait until it accepts connections
for i in $(seq 1 30); do docker exec ttech-db pg_isready -U postgres -q && break; sleep 2; done
docker exec ttech-db psql -U postgres -tAc 'select 1'
