#!/usr/bin/env bash
# usage: expose-db-port.sh <supabase-docker-dir>
# Publishes the db container's 5432 on 127.0.0.1:54329 (host only) with a compose override.
set -euo pipefail
cd "$1"
if [ -e docker-compose.override.yml ]; then
  echo "docker-compose.override.yml already exists. Stop and ask the owner." >&2
  exit 3
fi
docker compose config --services | grep -qx db || { echo "service 'db' not found" >&2; exit 4; }
cat > docker-compose.override.yml <<'YAML'
services:
  db:
    ports:
      - "127.0.0.1:54329:5432"
YAML
docker compose up -d db
for i in $(seq 1 60); do
  if docker compose exec -T db pg_isready -U postgres -h localhost >/dev/null 2>&1; then break; fi
  sleep 2
done
ss -ltn | grep -q '127.0.0.1:54329' || { echo "port 54329 is not listening" >&2; exit 5; }
echo "ok"
