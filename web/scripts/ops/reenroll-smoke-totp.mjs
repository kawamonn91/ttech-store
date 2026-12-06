// スモークテスト用の管理者の2段階認証(TOTP)を登録し直す(フェーズ4 の 4-13 の F。移行で TOTP が消えるため)。
// 使い方(web で): $env:TTECH_ENV_FILE = ".env.prod.local"; node scripts\ops\reenroll-smoke-totp.mjs
// SMOKE_ADMIN_EMAIL・SMOKE_ADMIN_PASSWORD でログインし、factors → challenge → verify を行い、
// 新しい秘密鍵で .env.prod.local の SMOKE_ADMIN_TOTP_SECRET の行を書き換える。値は表示しない。
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { generate } from "otplib";

const file = path.resolve(process.env.TTECH_ENV_FILE ?? ".env.prod.local");
const text = readFileSync(file, "utf8");
const get = (name) => {
  const line = text.split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line ? line.slice(name.length + 1).trim().replace(/^"|"$/g, "") : "";
};
const site = (process.env.SMOKE_SITE || "https://store.kawamonn.com").replace(/\/$/, "");
const email = get("SMOKE_ADMIN_EMAIL");
const password = get("SMOKE_ADMIN_PASSWORD");
if (!email || !password) throw new Error("SMOKE_ADMIN_EMAIL・SMOKE_ADMIN_PASSWORD がありません");

async function call(method, p, body, token) {
  const res = await fetch(`${site}/api/v1/auth/${p}`, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${p} が ${res.status} で失敗しました: ${json.msg ?? json.error_code ?? ""}`);
  return json;
}

const login = await call("POST", "token?grant_type=password", { email, password });
const token = login.access_token;
const factor = await call("POST", "factors", { factor_type: "totp" }, token);
const secret = factor.totp.secret;
const challenge = await call("POST", `factors/${factor.id}/challenge`, {}, token);
await call("POST", `factors/${factor.id}/verify`, { challenge_id: challenge.id, code: await generate({ secret }) }, token);

const lines = text.split(/\r?\n/);
const i = lines.findIndex((l) => l.startsWith("SMOKE_ADMIN_TOTP_SECRET="));
if (i >= 0) lines[i] = `SMOKE_ADMIN_TOTP_SECRET=${secret}`;
else lines.push(`SMOKE_ADMIN_TOTP_SECRET=${secret}`);
writeFileSync(file, lines.join(text.includes("\r\n") ? "\r\n" : "\n"));
console.log("スモーク用の管理者の2段階認証を登録し直し、SMOKE_ADMIN_TOTP_SECRET を書き換えました");
