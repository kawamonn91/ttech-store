#!/usr/bin/env node
// 手元の検証環境の web/.env.local を作る(DB は db/compose.yml の素の PostgreSQL。npm run stack:start)。
// 外部のサービス(本物の R2・GitHub・メール)には一切つながない値だけを書く。
// 今の .env.local がローカル以外を向いていて、退避(.env.cloud.local)が無ければ止まる。
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(webRoot, ".env.local");

if (existsSync(target)) {
  const current = readFileSync(target, "utf8");
  const url = current.match(/^DATABASE_URL=(.*)$/m)?.[1]?.trim() ?? "";
  const isLocal = !url || /@(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (!isLocal && !existsSync(path.join(webRoot, ".env.cloud.local"))) {
    throw new Error(".env.local がローカル以外を向いています。先に .env.cloud.local に退避してください");
  }
}

/** db/compose.yml の DB(ポート 55432)。パスワードは手元だけの固定値(tests/support/db-roles.sql) */
const dbUrl = (user) => `postgresql://${user}:local-only@127.0.0.1:55432/postgres`;

const lines = {
  // Web はロール ttech_web でつなぐ。データの用意などは管理者の接続を使う
  DATABASE_URL: dbUrl("ttech_web"),
  DATABASE_ADMIN_URL: dbUrl("postgres"),
  AUTH_DATABASE_URL: dbUrl("ttech_auth"),
  // Better Auth(ローカル専用の固定値)
  BETTER_AUTH_SECRET: "local-better-auth-secret-0123456789abcdef",
  MFA_ENCRYPTION_KEY: "0".repeat(64),
  AUTH_AUTOCONFIRM: "true",
  GOOGLE_CLIENT_ID: "local",
  GOOGLE_CLIENT_SECRET: "local",
  // テストは同じ所から何十回もログインするので、Better Auth の回数制限を切る(本番は効かせる)
  AUTH_RATE_LIMIT: "off",
  R2_ACCOUNT_ID: "local",
  R2_ACCESS_KEY_ID: "local",
  R2_SECRET_ACCESS_KEY: "local",
  R2_BUCKET: "ttech-test",
  R2_ENDPOINT: "http://127.0.0.1:59000",
  SCAN_WEBHOOK_SECRET: "local-scan-secret",
  DEVICE_HASH_SALT: "local-salt",
  NOTIFY_WEBHOOK_SECRET: "local-notify-secret",
  NEXT_PUBLIC_SITE_URL: "http://127.0.0.1:3100",
  GITHUB_DISPATCH_TOKEN: "",
  GITHUB_REPO: "",
  RESEND_API_KEY: "",
  ADMIN_NOTIFY_EMAIL: "",
  // メールは送らず、このファイルに貯める(API テストが中身を確かめる)
  MAIL_SINK_FILE: "tests/.mail-sink.jsonl",
  ADMIN_USER_ID: "",
};
const body = "# 手元の検証環境(npm run local-env で作り直せる)。本物のサービスにはつながない\n"
  + Object.entries(lines).map(([k, v]) => `${k}=${v}`).join("\n") + "\n";
writeFileSync(target, body);
console.log(`書きました: ${target}`);
