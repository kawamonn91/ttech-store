#!/usr/bin/env bash
# usage: copy-data.sh <old-container> <old-superuser> <new-container>
# Copies data only (public, private, ops) from the old database to the new one, then compares row counts.
set -euo pipefail
old="$1"; olduser="$2"; new="$3"
docker exec "$old" pg_dump -U "$olduser" -d postgres --data-only -Fc -n public -n private -n ops -f /tmp/data.dump
docker cp "$old:/tmp/data.dump" /tmp/ttech-data.dump
docker cp /tmp/ttech-data.dump "$new:/tmp/data.dump"
docker exec "$new" pg_restore -U postgres -d postgres --data-only --disable-triggers --exit-on-error /tmp/data.dump
q="select string_agg(t || '=' || n, ',' order by t) from (select table_schema || '.' || table_name as t, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text as n from information_schema.tables where table_schema in ('public','private','ops') and table_type = 'BASE TABLE') s"
a="$(docker exec "$old" psql -U "$olduser" -d postgres -tAc "$q")"
b="$(docker exec "$new" psql -U postgres -d postgres -tAc "$q")"
rm -f /tmp/ttech-data.dump
docker exec "$old" rm -f /tmp/data.dump
docker exec "$new" rm -f /tmp/data.dump
if [ "$a" != "$b" ]; then echo "row counts differ" >&2; echo "old: $a" >&2; echo "new: $b" >&2; exit 6; fi
echo "row counts match"
