#!/usr/bin/env bash
# usage: printf '%s' "$value" | set-env.sh <env-file> <NAME>
# Replaces (or adds) NAME=value. The value comes from stdin so it never appears in the process list.
set -euo pipefail
file="$1"; name="$2"
value="$(cat | tr -d '\r\n')"
touch "$file"
cp "$file" "$file.bak.$(date -u +%Y%m%dT%H%M%SZ)"
grep -v "^$name=" "$file" > "$file.tmp" || true
printf '%s=%s\n' "$name" "$value" >> "$file.tmp"
mv "$file.tmp" "$file"
chmod 600 "$file"
echo "set $name in $file"
