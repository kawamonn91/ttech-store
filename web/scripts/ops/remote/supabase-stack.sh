#!/usr/bin/env bash
# usage: supabase-stack.sh <supabase-docker-dir> stop|start
# Stops or starts the Supabase containers without removing them or their volumes.
set -euo pipefail
cd "$1"
docker compose "$2"
docker compose ps -a --format '{{.Name}} {{.State}}'
