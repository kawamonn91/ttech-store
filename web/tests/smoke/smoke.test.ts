import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { authDriver } from "../support/auth-driver";
import { webRoot } from "../support/env";
import { diaryDriver } from "../scenarios/diary";

/**
 * 本番のスモークテスト(既定は https://store.kawamonn.com。リハーサルでは SMOKE_BASE_URL で手元に向ける)。利用者と同じ権限だけで確かめる(service role の鍵は読まない)。
 * 値は web/.env.prod.local から読む。ログインはアプリと同じ /api/v1/auth、日記はアプリと同じ /api/v1/diary を使う。
 */
const WANT = ["SMOKE_USER_EMAIL", "SMOKE_USER_PASSWORD", "SMOKE_ADMIN_EMAIL", "SMOKE_ADMIN_PASSWORD", "SMOKE_ADMIN_TOTP_SECRET"];
const env: Record<string, string> = {};
for (const line of readFileSync(path.join(webRoot, ".env.prod.local"), "utf8").split(/\r?\n/)) {
  const i = line.indexOf("=");
  if (i < 0 || line.startsWith("#")) continue;
  const k = line.slice(0, i).trim();
  if (WANT.includes(k)) env[k] = line.slice(i + 1).trim().replace(/^"|"$/g, "");
}
const SITE = (process.env.SMOKE_BASE_URL || "https://store.kawamonn.com").replace(/\/+$/, "");
/** 手元に向けたとき(リハーサル)。画像は R2 が偽物なので確かめない */
const LOCAL = /^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SITE);
const driver = authDriver({ siteUrl: SITE });
const user = { email: env.SMOKE_USER_EMAIL, password: env.SMOKE_USER_PASSWORD };
const admin = { email: env.SMOKE_ADMIN_EMAIL, password: env.SMOKE_ADMIN_PASSWORD, totpSecret: env.SMOKE_ADMIN_TOTP_SECRET };

/**
 * 接続そのものの失敗(家の 4G 回線で、TCP の接続が時間切れになることがある)だけ、3回までやり直す。
 * HTTP の応答(500 など)はやり直さず、そのまま確かめる。
 */
async function fetchRetry(url: string, init?: RequestInit): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetch(url, init);
    } catch (e) {
      if (attempt >= 3) throw e;
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
}

async function get(p: string, headers: Record<string, string> = {}) {
  const res = await fetchRetry(p.startsWith("http") ? p : `${SITE}${p}`, { headers, redirect: "manual" });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- テストでは応答の JSON を形を決めずに読む
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* HTML */ }
  return { status: res.status, json };
}

describe("公開のページと API", () => {
  it.each(["/", "/api/v1/apps", "/api/v1/categories", "/api/v1/home", "/api/v1/index"])("%s は 200", async (p) => {
    expect((await get(p)).status).toBe(200);
  });

  it("アプリ一覧の形と、全アプリの詳細・アイコン・スクリーンショット", async () => {
    const list = await get("/api/v1/apps?limit=50");
    expect(Array.isArray(list.json.items)).toBe(true);
    expect(list.json.items.length).toBeGreaterThan(0);
    for (const a of list.json.items) {
      expect(a).toMatchObject({ id: expect.any(String), slug: expect.any(String), name: expect.any(String) });
      const d = await get(`/api/v1/apps/${a.slug}`);
      expect(d.status, a.slug).toBe(200);
      const detail = d.json.app ?? d.json;
      if (LOCAL) continue;
      for (const u of [detail.iconUrl, ...(detail.screenshots ?? [])].filter(Boolean)) {
        expect((await fetchRetry(u, { method: "HEAD" })).status, u).toBe(200);
      }
    }
  });
});

describe("ログインしていない呼び出し", () => {
  it.each(["/rest/v1/profiles", "/auth/v1/settings"])("古い Supabase の口 %s はもう無い(404)", async (p) => {
    expect((await get(p)).status).toBe(404);
  });
  it.each(["/api/admin/overview", "/api/admin/users"])("管理 API %s は 401", async (p) => {
    expect((await get(p)).status).toBe(401);
  });
  it("開発者 API は 401", async () => {
    const res = await fetch(`${SITE}/api/developer/apps`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    expect(res.status).toBe(401);
  });
});

describe("スモーク用の一般ユーザー", () => {
  let token = "";
  let me = "";
  const created: string[] = [];
  beforeAll(async () => {
    token = await driver.bearer(user);
    // トークンは JWT ではないので、自分の ID はユーザー情報の API から読む
    me = (await get("/api/v1/auth/user", { Authorization: `Bearer ${token}` })).json.id;
  });
  afterAll(async () => {
    const d = diaryDriver({ token: async () => token, userId: () => me, apiBase: SITE });
    for (const id of created) await d.deleteEntry("smoke-user", id);
  });

  it("アカウントの情報(自分のプロフィール)が読める", async () => {
    const r = await get("/api/v1/auth/user", { Authorization: `Bearer ${token}` });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ id: me, email: user.email });
  });

  it("ストアアプリのマイページの API が読める", async () => {
    const r = await get("/api/v1/me/account", { Authorization: `Bearer ${token}` });
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ role: "user", pending_releases: [] });
  });

  it("日記に投稿して、自分のタイムラインに出て、消せる", async () => {
    const d = diaryDriver({ token: async () => token, userId: () => me, apiBase: SITE });
    const id = await d.createEntry("smoke-user", { body: "スモークテストの投稿(自動で消えます)", visibility: "private" });
    created.push(id);
    expect((await d.timeline("smoke-user", 20)).some((e) => e.id === id)).toBe(true);
    expect(await d.deleteEntry("smoke-user", id)).toBeLessThan(300);
    expect((await d.timeline("smoke-user", 20)).some((e) => e.id === id)).toBe(false);
  });

  it("管理 API は 401/403", async () => {
    expect([401, 403]).toContain((await get("/api/admin/overview", { Authorization: `Bearer ${token}` })).status);
  });
});

describe("スモーク用の管理者(2段階認証つき)", () => {
  it("2段階認証の前は 401、後は管理 API の一覧が 200", async () => {
    const aal1 = await driver.bearer(admin);
    expect((await get("/api/admin/overview", { Authorization: `Bearer ${aal1}` })).status).toBe(401);
    const aal2 = await driver.bearer(admin, { aal2: true });
    for (const p of ["/api/admin/overview", "/api/admin/apps", "/api/admin/users"]) {
      expect((await get(p, { Authorization: `Bearer ${aal2}` })).status, p).toBe(200);
    }
  });
});
