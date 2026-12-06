#!/usr/bin/env node
// 手元・CI の DB(db/compose.yml)を作り直す: スキーマを消す → db/bootstrap.sql → 全マイグレーション → db/seed.sql(--no-seed で省く)
// → tests/support/db-roles.sql(手元だけのパスワード)。ローカル以外の DB には何もしない。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { loadEnvLocal } from "./lib/cli-env.mjs";
import { migrate } from "./db-migrate.mjs";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbDir = path.resolve(webRoot, "..", "db");
export const LOCAL_ADMIN_URL = "postgresql://postgres:local-only@127.0.0.1:55432/postgres";

async function runFile(adminUrl, file) {
  const db = new pg.Client({ connectionString: adminUrl });
  await db.connect();
  try {
    await db.query(readFileSync(file, "utf8"));
  } finally {
    await db.end();
  }
}

/** DB をまっさらにして、マイグレーションと seed を入れ直す。seed: false なら seed は入れない(本番のデータを写すリハーサル用) */
export async function resetDb(adminUrl = LOCAL_ADMIN_URL, { log = console.log, seed = true } = {}) {
  const host = new URL(adminUrl.replace(/^postgres(ql)?:/, "http:")).hostname;
  if (!/^(127\.0\.0\.1|localhost)$/.test(host)) throw new Error("ローカル以外の DB は作り直しません");
  const db = new pg.Client({ connectionString: adminUrl });
  await db.connect();
  try {
    await db.query(`drop schema if exists public, private, ops, auth, extensions cascade`);
    await db.query(`create schema public`);
    await db.query(`grant usage on schema public to public`);
  } finally {
    await db.end();
  }
  await runFile(adminUrl, path.join(dbDir, "bootstrap.sql"));
  await migrate(adminUrl, { log });
  if (seed) await runFile(adminUrl, path.join(dbDir, "seed.sql"));
  await runFile(adminUrl, path.join(webRoot, "tests", "support", "db-roles.sql"));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  loadEnvLocal();
  const seed = !process.argv.includes("--no-seed");
  await resetDb(process.env.DATABASE_ADMIN_URL || LOCAL_ADMIN_URL, { seed });
  console.log(seed ? "DB を作り直しました" : "DB を作り直しました(seed なし)");
}
