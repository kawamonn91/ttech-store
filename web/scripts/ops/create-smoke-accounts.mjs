#!/usr/bin/env node
// 本番のスモークテスト用のアカウント(一般・管理者)を作り、値を web/.env.prod.local に追記する。
// 使い方: $env:TTECH_ENV_FILE = ".env.prod.local"; node scripts\ops\create-smoke-accounts.mjs
// 値(パスワード・TOTP の秘密鍵)は画面に出さない。同じメールのユーザーがいたら、何もせずに止まる。
import { appendFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { generate } from "otplib";
import { loadEnvLocal, need, webRoot } from "../lib/cli-env.mjs";

loadEnvLocal();
const env = process.env;
const url = need(env, "NEXT_PUBLIC_SUPABASE_URL").replace(/\/+$/, "");
const anon = need(env, "NEXT_PUBLIC_SUPABASE_ANON_KEY");
const service = need(env, "SUPABASE_SERVICE_ROLE_KEY");
if (new URL(url).hostname !== "store.kawamonn.com") throw new Error("本番(store.kawamonn.com)以外を向いています");
if (env.SMOKE_USER_EMAIL || env.SMOKE_ADMIN_EMAIL) throw new Error(".env.prod.local に SMOKE_* が既にあります");

const USER = "smoke-user@store.kawamonn.com";
const ADMIN = "smoke-admin@store.kawamonn.com";

async function call(p, { method = "POST", key = anon, token, json } = {}) {
  const headers = { apikey: key, "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${url}${p}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${p.split("?")[0]} → ${res.status}`);
  return text ? JSON.parse(text) : null;
}

// 既にいないか(管理 API のユーザー一覧からメールで探す)
for (let page = 1; ; page++) {
  const r = await call(`/auth/v1/admin/users?page=${page}&per_page=200`, { method: "GET", key: service, token: service });
  const users = r.users ?? [];
  if (users.some((u) => u.email === USER || u.email === ADMIN)) throw new Error("スモーク用のユーザーが既にいます。作らずに止めます");
  if (users.length < 200) break;
}

async function create(email, name) {
  const password = randomBytes(24).toString("base64url");
  const u = await call("/auth/v1/admin/users", { key: service, token: service, json: { email, password, email_confirm: true, user_metadata: { full_name: name } } });
  return { id: u.id, password };
}

const user = await create(USER, "スモーク(一般)");
const admin = await create(ADMIN, "スモーク(管理者)");
await call(`/rest/v1/profiles?id=eq.${admin.id}`, { method: "PATCH", key: service, token: service, json: { role: "admin" } });

// 管理者に TOTP を登録して確認済みにする
const login = await call("/auth/v1/token?grant_type=password", { json: { email: ADMIN, password: admin.password } });
const factor = await call("/auth/v1/factors", { token: login.access_token, json: { factor_type: "totp", friendly_name: "smoke" } });
const challenge = await call(`/auth/v1/factors/${factor.id}/challenge`, { token: login.access_token, json: {} });
await call(`/auth/v1/factors/${factor.id}/verify`, { token: login.access_token, json: { challenge_id: challenge.id, code: await generate({ secret: factor.totp.secret }) } });

appendFileSync(path.join(webRoot, ".env.prod.local"), [
  "", "# 本番のスモークテスト用(scripts/ops/create-smoke-accounts.mjs で作成)",
  `SMOKE_USER_EMAIL=${USER}`, `SMOKE_USER_PASSWORD=${user.password}`,
  `SMOKE_ADMIN_EMAIL=${ADMIN}`, `SMOKE_ADMIN_PASSWORD=${admin.password}`, `SMOKE_ADMIN_TOTP_SECRET=${factor.totp.secret}`, "",
].join("\n"));
console.log("スモーク用のアカウントを作り、.env.prod.local に書きました(値は表示しません)");
