#!/usr/bin/env bash
# usage: supabase-compose-signup-env.sh <supabase-docker-dir>
# Makes the auth service read DISABLE_SIGNUP from .env (default false, the same as before).
# It does not restart anything. Undo: copy back docker-compose.yml.bak.<time>.
set -euo pipefail
cd "$1"
if grep -q 'GOTRUE_DISABLE_SIGNUP: "${DISABLE_SIGNUP:-false}"' docker-compose.yml; then echo "already done"; exit 0; fi
[ "$(grep -c 'GOTRUE_DISABLE_SIGNUP: "false"' docker-compose.yml)" = "1" ] || { echo "unexpected docker-compose.yml" >&2; exit 3; }
cp docker-compose.yml "docker-compose.yml.bak.$(date -u +%Y%m%dT%H%M%SZ)"
sed -i 's/GOTRUE_DISABLE_SIGNUP: "false"/GOTRUE_DISABLE_SIGNUP: "${DISABLE_SIGNUP:-false}"/' docker-compose.yml
docker compose config | grep -E 'GOTRUE_DISABLE_SIGNUP'
