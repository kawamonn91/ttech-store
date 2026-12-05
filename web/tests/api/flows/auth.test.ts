import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { supabaseAuthDriver } from "../../support/auth-driver";
import { readLocalEnv } from "../../support/env";
import { PASSWORD } from "../../support/fixtures";
import { api, credential, fixtures, resetFixtures } from "../../support/http";
import { freshTotp } from "../../support/totp";

// アプリ向けのログインの API(/api/v1/auth/*。GoTrue と同じ形、中身は Better Auth)と、ログインまわりの守り
const env = readLocalEnv();
let db: pg.Client;

beforeAll(async () => {
  await resetFixtures();
  db = new pg.Client({ connectionString: env.DATABASE_ADMIN_URL });
  await db.connect();
});
afterAll(async () => {
  await db.end();
});

const token = (email: string, password: string) => api("/api/v1/auth/token?grant_type=password", { method: "POST", body: { email, password } });
const bearer = (t: string) => ({ Authorization: `Bearer ${t}` });

/** アプリと同じ手順で新しい人を作ってログインする(ローカルは AUTH_AUTOCONFIRM なので、登録の応答がそのままセッション) */
async function signUp(): Promise<{ email: string; id: string; token: string }> {
  const email = `auth-${randomUUID().slice(0, 8)}@example.test`;
  const res = await api("/api/v1/auth/signup", { method: "POST", body: { email, password: PASSWORD } });
  expect(res.status).toBe(200);
  return { email, id: res.json.user.id, token: res.json.access_token };
}

describe("ログイン(password)", () => {
  it("正しければ GoTrue と同じ形のセッション", async () => {
    const p = fixtures().personas.user1;
    const res = await token(p.email, p.password);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ token_type: "bearer", user: { id: p.id, email: p.email, factors: [] } });
    expect(res.json.access_token).toEqual(expect.any(String));
    expect(res.json.refresh_token).toBe(res.json.access_token);
    expect(res.json.expires_in).toBeGreaterThan(60 * 60 * 24 * 29);
    expect(res.json.expires_at).toBe(Math.floor(Date.now() / 1000) + res.json.expires_in);
  });

  it("パスワードの誤りは 400 invalid_credentials(GoTrue と同じ項目)", async () => {
    const res = await token(fixtures().personas.user1.email, "wrong-password-1");
    expect(res.status).toBe(400);
    expect(res.json).toMatchObject({ error: "invalid_grant", error_code: "invalid_credentials", msg: expect.any(String), error_description: expect.any(String) });
  });

  it("BAN 中はログインできない(400 user_banned)", async () => {
    const p = fixtures().personas.banned;
    const res = await token(p.email, p.password);
    expect(res.status).toBe(400);
    expect(res.json.error_code).toBe("user_banned");
  });

  it("新規登録: 既にあれば 422 user_already_exists。短いパスワードは 422", async () => {
    const taken = await api("/api/v1/auth/signup", { method: "POST", body: { email: fixtures().personas.user1.email, password: PASSWORD } });
    expect(taken.status).toBe(422);
    expect(taken.json.error_code).toBe("user_already_exists");
    const weak = await api("/api/v1/auth/signup", { method: "POST", body: { email: `w-${randomUUID().slice(0, 8)}@example.test`, password: "short" } });
    expect(weak.status).toBe(422);
  });

  it("新規登録した人はプロフィールができ、ストアの API を使える", async () => {
    const u = await signUp();
    const me = await api("/api/v1/me/account", { headers: bearer(u.token) });
    expect(me.status).toBe(200);
    expect(me.json.role).toBe("user");
    const { rows } = await db.query(`select display_name from public.profiles where id = $1`, [u.id]);
    expect(rows[0].display_name).toBe(u.email.split("@")[0]);
  });
});

describe("BAN", () => {
  it("BAN すると、それまでのセッションも使えなくなる", async () => {
    const u = await signUp();
    expect((await api("/api/v1/auth/user", { headers: bearer(u.token) })).status).toBe(200);
    const ban = await api(`/api/admin/users/${u.id}/ban`, { method: "POST", persona: "admin", body: { reason: "テスト" } });
    expect(ban.status).toBe(200);
    expect((await api("/api/v1/auth/user", { headers: bearer(u.token) })).status).toBe(401);
    expect((await api("/api/v1/me/account", { headers: bearer(u.token) })).status).toBe(401);
    expect((await api("/api/v1/auth/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: u.token } })).status).toBe(400);
  });
});

describe("更新とログアウト", () => {
  it("refresh_token で同じトークンが返り、ログアウト後は 400 refresh_token_not_found", async () => {
    const u = await signUp();
    const refreshed = await api("/api/v1/auth/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: u.token } });
    expect(refreshed.status).toBe(200);
    expect(refreshed.json.access_token).toBe(u.token);
    expect((await api("/api/v1/auth/logout", { method: "POST", headers: bearer(u.token) })).status).toBe(204);
    const after = await api("/api/v1/auth/token?grant_type=refresh_token", { method: "POST", body: { refresh_token: u.token } });
    expect(after.status).toBe(400);
    expect(after.json.error_code).toBe("refresh_token_not_found");
    expect((await api("/api/v1/auth/user", { headers: bearer(u.token) })).status).toBe(401);
  });

  it("知らない grant_type は 400", async () => {
    expect((await api("/api/v1/auth/token?grant_type=magic", { method: "POST", body: {} })).status).toBe(400);
  });
});

describe("Google の IDトークン", () => {
  it("nonce の無い要求は断る(使い回された IDトークンを防ぐ)", async () => {
    const res = await api("/api/v1/auth/token?grant_type=id_token", { method: "POST", body: { provider: "google", id_token: "x.y.z" } });
    expect(res.status).toBe(400);
    expect(res.json.error_code).toBe("validation_failed");
  });

  it("確かめられない IDトークンは 400 bad_id_token", async () => {
    const res = await api("/api/v1/auth/token?grant_type=id_token", { method: "POST", body: { provider: "google", id_token: "x.y.z", nonce: "n" } });
    expect(res.status).toBe(400);
    expect(res.json.error_code).toBe("bad_id_token");
  });
});

describe("2段階認証(TOTP)", () => {
  /** 登録して確認する。確認するとそのセッションは aal2 になる */
  async function enroll(t: string): Promise<{ factorId: string; secret: string }> {
    const f = await api("/api/v1/auth/factors", { method: "POST", headers: bearer(t), body: { factor_type: "totp" } });
    expect(f.status).toBe(200);
    expect(f.json.totp.qr_code).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(f.json.totp.uri).toContain("otpauth://totp/");
    const c = await api(`/api/v1/auth/factors/${f.json.id}/challenge`, { method: "POST", headers: bearer(t), body: {} });
    const v = await api(`/api/v1/auth/factors/${f.json.id}/verify`, {
      method: "POST", headers: bearer(t), body: { challenge_id: c.json.id, code: await freshTotp(f.json.totp.secret) },
    });
    expect(v.status).toBe(200);
    expect(v.json.user.factors).toEqual([expect.objectContaining({ id: f.json.id, factor_type: "totp", status: "verified" })]);
    return { factorId: f.json.id, secret: f.json.totp.secret };
  }

  it("同じコードを2回使うと、2回目は失敗する", async () => {
    const u = await signUp();
    const { factorId, secret } = await enroll(u.token);
    const again = await token(u.email, PASSWORD);
    const code = await freshTotp(secret);
    const c1 = await api(`/api/v1/auth/factors/${factorId}/challenge`, { method: "POST", headers: bearer(again.json.access_token), body: {} });
    const ok = await api(`/api/v1/auth/factors/${factorId}/verify`, { method: "POST", headers: bearer(again.json.access_token), body: { challenge_id: c1.json.id, code } });
    expect(ok.status).toBe(200);
    const c2 = await api(`/api/v1/auth/factors/${factorId}/challenge`, { method: "POST", headers: bearer(again.json.access_token), body: {} });
    const replay = await api(`/api/v1/auth/factors/${factorId}/verify`, { method: "POST", headers: bearer(again.json.access_token), body: { challenge_id: c2.json.id, code } });
    expect(replay.status).toBe(422);
    expect(replay.json.error_code).toBe("mfa_verification_failed");
  });

  it("別のセッションの challenge_id は使えない", async () => {
    const u = await signUp();
    const { factorId, secret } = await enroll(u.token);
    const other = (await token(u.email, PASSWORD)).json.access_token as string;
    const c = await api(`/api/v1/auth/factors/${factorId}/challenge`, { method: "POST", headers: bearer(u.token), body: {} });
    const v = await api(`/api/v1/auth/factors/${factorId}/verify`, { method: "POST", headers: bearer(other), body: { challenge_id: c.json.id, code: await freshTotp(secret) } });
    expect(v.status).toBe(422);
  });

  it("違うコードが続くと 429 で断る", async () => {
    const u = await signUp();
    const { factorId } = await enroll(u.token);
    const t = (await token(u.email, PASSWORD)).json.access_token as string;
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const c = await api(`/api/v1/auth/factors/${factorId}/challenge`, { method: "POST", headers: bearer(t), body: {} });
      statuses.push((await api(`/api/v1/auth/factors/${factorId}/verify`, { method: "POST", headers: bearer(t), body: { challenge_id: c.json.id, code: "000000" } })).status);
    }
    expect(statuses.slice(0, 5)).toEqual([422, 422, 422, 422, 422]);
    expect(statuses[5]).toBe(429);
  });

  it("解除は aal2 のセッションでだけ(aal1 は 403 insufficient_aal)", async () => {
    const u = await signUp();
    const { factorId } = await enroll(u.token); // u.token は確認で aal2 になった
    const aal1 = (await token(u.email, PASSWORD)).json.access_token as string;
    const denied = await api(`/api/v1/auth/factors/${factorId}`, { method: "DELETE", headers: bearer(aal1) });
    expect(denied.status).toBe(403);
    expect(denied.json.error_code).toBe("insufficient_aal");
    expect((await api(`/api/v1/auth/factors/${factorId}`, { method: "DELETE", headers: bearer(u.token) })).status).toBe(200);
    expect((await api("/api/v1/auth/user", { headers: bearer(aal1) })).json.factors).toEqual([]);
  });

  it("他人の登録の ID は 404", async () => {
    const u = await signUp();
    const res = await api(`/api/v1/auth/factors/${fixtures().personas.adminTotp.id}/challenge`, { method: "POST", headers: bearer(u.token), body: {} });
    expect(res.status).toBe(404);
  });

  it("管理者(TOTP あり)は、aal1 では管理 API が 401 totp_required、aal2 で 200", async () => {
    const aal1 = await credential("adminTotp", "bearer");
    const r1 = await api("/api/admin/overview", { headers: bearer(aal1) });
    expect(r1.status).toBe(401);
    expect(r1.json.code).toBe("totp_required");
    const aal2 = await credential("adminTotp", "bearer", true);
    expect((await api("/api/admin/overview", { headers: bearer(aal2) })).status).toBe(200);
  });

  it("確認前の登録は、2段階認証が要る扱いにならない", async () => {
    const u = await signUp();
    await api("/api/v1/auth/factors", { method: "POST", headers: bearer(u.token), body: { factor_type: "totp" } });
    const user = await api("/api/v1/auth/user", { headers: bearer(u.token) });
    expect(user.json.factors[0].status).toBe("unverified");
    const { rows } = await db.query(`select verified_at from public.mfa_totp where user_id = $1`, [u.id]);
    expect(rows[0].verified_at).toBeNull();
  });

  it("TOTP の秘密鍵は暗号化して保存される(DB に平文が無い)", async () => {
    const u = await signUp();
    const f = await api("/api/v1/auth/factors", { method: "POST", headers: bearer(u.token), body: { factor_type: "totp" } });
    const { rows } = await db.query(`select secret_ciphertext from public.mfa_totp where user_id = $1`, [u.id]);
    expect(rows[0].secret_ciphertext).not.toContain(f.json.totp.secret);
  });
});

describe("ログインの表は外から読めない", () => {
  it.each(["ba_user", "ba_session", "ba_account", "ba_verification", "mfa_totp"])("%s: 未ログイン・一般ユーザーで PostgREST から読めない", async (table) => {
    const anon = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${table}?select=*`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY } });
    const body = await anon.json().catch(() => null);
    const closed = [401, 403, 404].includes(anon.status) || (anon.status === 200 && Array.isArray(body) && body.length === 0);
    expect(closed, `${anon.status} ${JSON.stringify(body).slice(0, 200)}`).toBe(true);
    // Better Auth のトークンは PostgREST の JWT ではないので、送っても未ログインより強くならない
    const user = await credential("user1", "bearer");
    const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/${table}?select=*`, { headers: { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, Authorization: `Bearer ${user}` } });
    expect(res.status).not.toBe(200);
  });
});

describe("古い版のアプリのトークン(LEGACY_SUPABASE_AUTH=1)", () => {
  it("Supabase Auth のトークンで、ストアの API が使える", async () => {
    const supa = supabaseAuthDriver({ url: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });
    const c = { email: `legacy-${randomUUID().slice(0, 8)}@example.test`, password: PASSWORD };
    const id = await supa.createUser({ ...c, displayName: "古いアプリ" });
    // 移行(マイグレーション B)で写したのと同じ形: 同じ ID の行を ba_user に入れる(プロフィールはトリガーが作る)
    await db.query(`insert into public.ba_user (id, name, email, "emailVerified") values ($1, '古いアプリ', $2, true)`, [id, c.email]);
    const legacy = await supa.bearer(c);
    const me = await api("/api/v1/me/account", { headers: bearer(legacy) });
    expect(me.status).toBe(200);
    expect(me.json.role).toBe("user");
  });
});
