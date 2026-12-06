#!/usr/bin/env bash
# usage: table-counts.sh <db-container> <db-superuser>
# Prints "schema.table=rows" for every base table in public, private and ops (sorted, comma separated).
set -euo pipefail
q="select string_agg(t || '=' || n, ',' order by t) from (select table_schema || '.' || table_name as t, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text as n from information_schema.tables where table_schema in ('public','private','ops') and table_type = 'BASE TABLE') s"
docker exec "$1" psql -U "$2" -d postgres -tAc "$q"
