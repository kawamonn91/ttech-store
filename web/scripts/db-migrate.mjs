#!/usr/bin/env node
// db/migrations/*.sql を名前の順に、ops.applied_migrations に無いものだけ、1つずつトランザクションで流して記録する。
// 接続先は DATABASE_ADMIN_URL(web/.env.local。TTECH_ENV_FILE で別のファイル)。
// 最初の baseline のときは ops の表がまだ無いので、表が無ければ「何も適用していない」とみなす(baseline が表を作る)。
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { loadEnvLocal, need } from "./lib/cli-env.mjs";

const migrationsDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "db", "migrations");

/** まだ流していないマイグレーションを流す。流した名前を返す */
export async function migrate(adminUrl, { log = console.log } = {}) {
  const db = new pg.Client({ connectionString: adminUrl });
  await db.connect();
  try {
    const exists = (await db.query(`select to_regclass('ops.applied_migrations') is not null as ok`)).rows[0].ok;
    const applied = new Set(exists ? (await db.query(`select name from ops.applied_migrations`)).rows.map((r) => r.name) : []);
    const done = [];
    for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort()) {
      const name = file.replace(/\.sql$/, "");
      if (applied.has(name)) continue;
      await db.query("begin");
      try {
        await db.query(readFileSync(path.join(migrationsDir, file), "utf8"));
        await db.query(`insert into ops.applied_migrations (name) values ($1)`, [name]);
        await db.query("commit");
      } catch (e) {
        await db.query("rollback");
        throw new Error(`${file} を流せませんでした: ${e instanceof Error ? e.message : e}`);
      }
      log(`適用しました: ${name}`);
      done.push(name);
    }
    return done;
  } finally {
    await db.end();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadEnvLocal();
  const done = await migrate(need(process.env, "DATABASE_ADMIN_URL"));
  if (!done.length) console.log("流すマイグレーションはありません");
}
