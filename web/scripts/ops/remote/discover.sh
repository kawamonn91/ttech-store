#!/usr/bin/env bash
# usage: discover.sh <deploy-dir>
# Prints the server layout (names and paths only, never values).
set -uo pipefail
echo "== containers"
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Ports}}'
db="$(docker ps --format '{{.Names}} {{.Image}}' | awk '$2 ~ /postgres/ {print $1}' | head -1)"
echo "== db_container=$db"
if [ -n "$db" ]; then
  echo "== compose_dir=$(docker inspect "$db" --format '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}')"
  echo "== db_version=$(docker exec "$db" psql -U postgres -d postgres -tAc 'show server_version' 2>&1 | head -1)"
fi
echo "== pm2 processes"
pm2 jlist 2>/dev/null | python3 -c 'import json,sys
for p in json.load(sys.stdin): print(p["name"], p["pm2_env"].get("pm_cwd"), p["pm2_env"].get("status"))' || true
echo "== web env files (names only)"
ls -la "$1"/web/.env* 2>/dev/null || echo "(none)"
for f in "$1"/web/.env*; do [ -e "$f" ] && echo "$f -> $(readlink -f "$f")"; done
echo "== env file candidates"
ls -la "$HOME"/.config/*/env 2>/dev/null || echo "(none)"
