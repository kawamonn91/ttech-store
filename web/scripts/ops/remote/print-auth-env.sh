#!/usr/bin/env bash
# usage: print-auth-env.sh <variable-name>
# Prints one environment variable of the Supabase auth container (used only to copy it into the web env file).
set -euo pipefail
c="$(docker ps --format '{{.Names}} {{.Image}}' | awk '$2 ~ /gotrue|supabase\/auth/ {print $1}' | head -1)"
[ -n "$c" ] || { echo "auth container not found" >&2; exit 3; }
docker exec "$c" printenv "$1"
