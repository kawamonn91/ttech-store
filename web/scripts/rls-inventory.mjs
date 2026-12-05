#!/usr/bin/env node
// 今の RLS ポリシーと security definer の関数の一覧を docs/supabase-removal/rls-inventory.md に書く(フェーズ7の準備)。
// 手元の検証環境の DB(web/.env.local の DATABASE_ADMIN_URL)を読む。
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envText = readFileSync(path.join(webRoot, ".env.local"), "utf8");
const dbUrl = envText.match(/^DATABASE_ADMIN_URL=(.*)$/m)?.[1]?.trim();
if (!dbUrl || !/@(127\.0\.0\.1|localhost)[:/]/.test(dbUrl)) throw new Error("DATABASE_ADMIN_URL がローカルを向いていません");

const cell = (v) => (v == null ? "" : String(v).replace(/\|/g, "\|").replace(/\s*\n\s*/g, " "));
const db = new pg.Client({ connectionString: dbUrl });
await db.connect();
try {
  const policies = (await db.query(
    `select schemaname, tablename, policyname, cmd, roles::text as roles, qual, with_check
     from pg_policies where schemaname in ('public', 'storage') order by schemaname, tablename, policyname`,
  )).rows;
  const definers = (await db.query(
    `select proname, pg_get_function_identity_arguments(oid) as args from pg_proc
     where prosecdef and pronamespace = 'public'::regnamespace order by proname, args`,
  )).rows;
  const lines = [
    "# RLS ポリシーの一覧",
    "",
    "`web/scripts/rls-inventory.mjs` で、手元の検証環境の DB(全マイグレーションを適用したもの)から作った一覧。フェーズ7で、各ポリシーを Web のコードのどこで判定するかの対応表を作るときに使う。",
    "",
    `ポリシー: ${policies.length} 件`,
    "",
    "| schema | table | policy | cmd | roles | using | with check |",
    "|---|---|---|---|---|---|---|",
    ...policies.map((p) => `| ${[p.schemaname, p.tablename, p.policyname, p.cmd, p.roles, p.qual, p.with_check].map(cell).join(" | ")} |`),
    "",
    `## security definer の関数(public): ${definers.length} 件`,
    "",
    "| 関数 | 引数 |",
    "|---|---|",
    ...definers.map((f) => `| ${cell(f.proname)} | ${cell(f.args)} |`),
    "",
  ];
  writeFileSync(path.resolve(webRoot, "..", "docs", "supabase-removal", "rls-inventory.md"), lines.join("\n"));
  console.log(`ポリシー ${policies.length} 件、security definer ${definers.length} 件を書きました`);
} finally {
  await db.end();
}
