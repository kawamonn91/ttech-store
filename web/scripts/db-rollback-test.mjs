// db/migrations がすべて適用された状態から、db/rollback/*.down.sql を新しい順に実行し、
// そのあと db-migrate.mjs で再度適用できることを確かめる（CI の database ジョブで実行）。
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadEnvLocal, need } from "./lib/cli-env.mjs";
import { migrate } from "./db-migrate.mjs";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const rollbackDir = path.join(rootDir, "db", "rollback");

async function testRollback(adminUrl) {
  // Supabase 脱却過渡期の 20261210〜20261212 は旧作業用テーブルに依存 / 不可逆のため、20261213 以降の新規マイグレーションを検証対象とする
  const downFiles = readdirSync(rollbackDir)
    .filter((f) => f.endsWith(".down.sql") && f > "20261212999999")
    .sort()
    .reverse();
  if (!downFiles.length) {
    console.log("20261213 以降の新規ロールバック対象なし (スキップ)");
    return;
  }

  const db = new pg.Client({ connectionString: adminUrl });
  await db.connect();
  try {
    for (const file of downFiles) {
      const name = file.replace(/\.down\.sql$/, "");
      await db.query("begin");
      try {
        await db.query(readFileSync(path.join(rollbackDir, file), "utf8"));
        await db.query("delete from ops.applied_migrations where name = $1", [name]);
        await db.query("commit");
      } catch (e) {
        await db.query("rollback");
        throw new Error(`${file} のロールバックに失敗しました: ${e instanceof Error ? e.message : e}`);
      }
      console.log(`ロールバック OK: ${file}`);
    }
  } finally {
    await db.end();
  }

  const reapplied = await migrate(adminUrl);
  if (reapplied.length !== downFiles.length) {
    throw new Error(`再適用件数が一致しません: expected=${downFiles.length} actual=${reapplied.length}`);
  }
  console.log(`再適用 OK: ${reapplied.length} 件`);
}

loadEnvLocal();
await testRollback(need(process.env, "DATABASE_ADMIN_URL"));
