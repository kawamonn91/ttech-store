#!/usr/bin/env node
// ローカルの Supabase(npm run stack:start)の接続情報から web/.env.local を作る。
// 外部のサービス(本物の R2・GitHub・メール)には一切つながない値だけを書く。
// 今の .env.local がローカル以外を向いていて、退避(.env.cloud.local)が無ければ止まる。
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(webRoot, ".env.local");

if (existsSync(target)) {
  const current = readFileSync(target, "utf8");
  const url = current.match(/^NEXT_PUBLIC_SUPABASE_URL=(.*)$/m)?.[1]?.trim() ?? "";
  const isLocal = /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (!isLocal && !existsSync(path.join(webRoot, ".env.cloud.local"))) {
    throw new Error(".env.local がローカル以外を向いています。先に .env.cloud.local に退避してください");
  }
}

const out = execFileSync("npx", ["supabase", "status", "-o", "env", "--workdir", ".."], { cwd: webRoot, encoding: "utf8", shell: true });
const status = Object.fromEntries(
  out.split(/\r?\n/).filter((l) => l.includes("=")).map((l) => {
    const i = l.indexOf("=");
    return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
  }),
);
for (const key of ["API_URL", "ANON_KEY", "SERVICE_ROLE_KEY", "DB_URL", "JWT_SECRET"]) {
  if (!status[key]) throw new Error(`supabase status の出力に ${key} がありません(CLI の版で名前が違う可能性。出力のキー名を確かめて直すこと)`);
}

/** 管理者の接続文字列から、同じホスト・ポートの ttech_web の接続文字列を作る(ポートは決め打ちしない) */
function webDbUrl(adminUrl) {
  const u = new URL(adminUrl);
  u.username = "ttech_web";
  u.password = "local-only";
  return u.toString();
}

/** Better Auth がつなぐロール ttech_auth(tests/support/db-roles.sql でローカルだけログインできる) */
function authDbUrl(adminUrl) {
  const u = new URL(adminUrl);
  u.username = "ttech_auth";
  u.password = "local-only";
  return u.toString();
}

const lines = {
  NEXT_PUBLIC_SUPABASE_URL: status.API_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: status.ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY: status.SERVICE_ROLE_KEY,
  SUPABASE_JWT_SECRET: status.JWT_SECRET,
  // Web はロール ttech_web でつなぐ(tests/support/db-roles.sql で作る)。データの用意などは管理者の接続を使う
  DATABASE_URL: webDbUrl(status.DB_URL),
  DATABASE_ADMIN_URL: status.DB_URL,
  AUTH_DATABASE_URL: authDbUrl(status.DB_URL),
  // Better Auth(ローカル専用の固定値)
  BETTER_AUTH_SECRET: "local-better-auth-secret-0123456789abcdef",
  MFA_ENCRYPTION_KEY: "0".repeat(64),
  AUTH_AUTOCONFIRM: "true",
  GOOGLE_CLIENT_ID: "local",
  GOOGLE_CLIENT_SECRET: "local",
  LEGACY_SUPABASE_AUTH: "1",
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
