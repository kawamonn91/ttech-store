#!/usr/bin/env bash
# usage: supabase-auth-signup.sh <supabase-docker-dir> disable|enable
# Stops (or reopens) sign-ups on the old Supabase Auth while the login moves to Better Auth.
set -euo pipefail
cd "$1"
value=true; [ "$2" = "enable" ] && value=false
cp .env ".env.bak.$(date -u +%Y%m%dT%H%M%SZ)"
if grep -q '^DISABLE_SIGNUP=' .env; then sed -i "s/^DISABLE_SIGNUP=.*/DISABLE_SIGNUP=$value/" .env; else echo "DISABLE_SIGNUP=$value" >> .env; fi
docker compose up -d auth
echo "DISABLE_SIGNUP=$value"
