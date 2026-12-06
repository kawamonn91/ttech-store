#!/usr/bin/env node
// フェーズ6 で1回だけ使う: ローカルの Supabase の DB(全マイグレーションを入れた状態)からスキーマを取り出し、
// 素の PostgreSQL 15 に流せる形にして db/migrations/<日時>_baseline.sql に書く。
// 使い方: npm run test:db(Supabase CLI)のあとで node scripts/db-baseline.mjs
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NAME = "20261208000000_baseline";
const CONTAINER = process.env.SUPABASE_DB_CONTAINER || "supabase_db_ttech-store";

const dump = execFileSync(
  "docker",
  ["exec", CONTAINER, "pg_dump", "-U", "postgres", "-d", "postgres", "--schema-only", "--no-owner", "-n", "public", "-n", "private", "-n", "ops"],
  { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);

// 素の PostgreSQL に無いロール
const SUPABASE_ROLES = /\b(postgres|supabase_admin|supabase_auth_admin|supabase_storage_admin|dashboard_user|pgbouncer|authenticator|supabase_realtime_admin|supabase_replication_admin|supabase_read_only_user|supabase_etl_admin)\b/;

const out = [];
for (const line of dump.split(/\r?\n/)) {
  if (/^\\(restrict|unrestrict) /.test(line)) continue; // psql だけが分かる行
  if (/^-- Dumped (from|by) /.test(line)) continue;
  if (/^SET transaction_timeout\b/.test(line)) continue; // PostgreSQL 17 から。15 には無い
  if (/^CREATE SCHEMA public;$/.test(line) || /^COMMENT ON SCHEMA public /.test(line)) continue;
  if (/^(GRANT|REVOKE|ALTER DEFAULT PRIVILEGES) /.test(line) && SUPABASE_ROLES.test(line)) continue;
  // MAINTAIN の権限は PostgreSQL 17 から。15 には無いので外す(手元の Supabase は 17、本番は 15)
  if (/^(GRANT|REVOKE) .*\bMAINTAIN\b/.test(line)) { out.push(line.replace(/,MAINTAIN\b|\bMAINTAIN,/, "")); continue; }
  // 設定はこのトランザクションの中だけにする(同じ接続で続けて流す次のマイグレーションに残さない)
  if (/^SET /.test(line)) { out.push(line.replace(/^SET /, "SET LOCAL ")); continue; }
  if (line === "SELECT pg_catalog.set_config('search_path', '', false);") { out.push("SELECT pg_catalog.set_config('search_path', '', true);"); continue; }
  out.push(line);
}

const header = [
  "-- Supabase のマイグレーション(db/archive/supabase-migrations/)をすべて入れた状態のスキーマ(public・private・ops)。",
  "-- フェーズ6 で web/scripts/db-baseline.mjs が作った。素の PostgreSQL では、先に db/bootstrap.sql を流しておく。",
  "-- Supabase だけにあったロールへの権限と、既定の権限(ALTER DEFAULT PRIVILEGES)は入れていない。新しい表の権限は、マイグレーションで明示する。",
  "",
];
const file = path.resolve(webRoot, "..", "db", "migrations", `${NAME}.sql`);
writeFileSync(file, header.join("\n") + out.join("\n").replace(/\n{3,}/g, "\n\n"));
console.log(`書きました: ${file}`);
