#!/usr/bin/env node
// 2つのスキーマのダンプ(pg_dump --schema-only)を比べ、違う行を表示する(フェーズ6 の 5-1)。
// baseline と同じ決まり(db-baseline.mjs)で、Supabase だけのロールへの権限・PostgreSQL の版で違う行を取り除き、
// 空行とコメントを消して並べ替えてから比べる。使い方: node scripts/ops/compare-schema.mjs <本番.sql> <手元.sql>
import { readFileSync } from "node:fs";

const SUPABASE_ROLES = /\b(postgres|supabase_admin|supabase_auth_admin|supabase_storage_admin|dashboard_user|pgbouncer|authenticator|supabase_realtime_admin|supabase_replication_admin|supabase_read_only_user|supabase_etl_admin)\b/;

export function schemaLines(text) {
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line || line.startsWith("--")) continue;
    if (/^\\(restrict|unrestrict) /.test(line)) continue;
    if (/^SET /.test(line) || /^SELECT pg_catalog\.set_config\('search_path'/.test(line)) continue;
    if (/^CREATE SCHEMA public;$/.test(line) || /^COMMENT ON SCHEMA public /.test(line)) continue;
    if (/^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES) /.test(line) && SUPABASE_ROLES.test(line)) continue;
    out.push(/^(GRANT|REVOKE) /.test(line) ? line.replace(/,MAINTAIN\b|\bMAINTAIN,/, "") : line);
  }
  return out;
}

function count(lines) {
  const m = new Map();
  for (const l of lines) m.set(l, (m.get(l) ?? 0) + 1);
  return m;
}

const [a, b] = process.argv.slice(2);
if (!a || !b) {
  console.error("使い方: node scripts/ops/compare-schema.mjs <本番.sql> <手元.sql>");
  process.exit(2);
}
const left = count(schemaLines(readFileSync(a, "utf8")));
const right = count(schemaLines(readFileSync(b, "utf8")));
const diff = [];
for (const [l, n] of left) if ((right.get(l) ?? 0) < n) diff.push(`< ${l}`);
for (const [l, n] of right) if ((left.get(l) ?? 0) < n) diff.push(`> ${l}`);
diff.sort((x, y) => x.slice(2).localeCompare(y.slice(2)));
for (const d of diff) console.log(d);
console.log(`違い: ${diff.length} 行(< は ${a} だけ、> は ${b} だけ)`);
process.exit(diff.length ? 1 : 0);
