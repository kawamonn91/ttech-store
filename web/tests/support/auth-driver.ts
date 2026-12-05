import { createServerClient } from "@supabase/ssr";
import { authCookieName } from "../../src/lib/auth-cookie";
import { freshTotp } from "./totp";

/**
 * ログインの方法を差し替えるための口。API テストとスモークテストは、ログインをこのインターフェース越しにだけ使う。
 * 環境変数 AUTH_DRIVER で切り替える: better-auth(既定。ストアの /api/v1/auth と /api/auth)・supabase(移行前の Supabase Auth)。
 */
export interface Credentials { email: string; password: string; totpSecret?: string }

export interface AuthDriver {
  /** 管理者の鍵でユーザーを作る(メール確認済み)。作ったユーザーの ID を返す */
  createUser(c: Credentials & { displayName: string }): Promise<string>;
  /** TOTP を登録して確認済みにする。秘密鍵を返す */
  enrollTotp(c: Credentials): Promise<string>;
  /** Authorization: Bearer に使うトークン。aal2 を求めたら TOTP まで済ませる */
  bearer(c: Credentials, opts?: { aal2?: boolean }): Promise<string>;
  /** Cookie ヘッダーの値(ブラウザでログインした状態) */
  cookie(c: Credentials, opts?: { aal2?: boolean }): Promise<string>;
}

export interface SupabaseAuthOptions { url: string; anonKey: string; serviceRoleKey?: string }
export interface AuthDriverOptions extends SupabaseAuthOptions {
  /** ストアの Web の URL(Better Auth のとき) */
  siteUrl: string;
}

export function authDriverName(): "better-auth" | "supabase" {
  const name = process.env.AUTH_DRIVER || "better-auth";
  if (name !== "better-auth" && name !== "supabase") throw new Error(`未対応の AUTH_DRIVER: ${name}`);
  return name;
}

export function authDriver(opts: AuthDriverOptions): AuthDriver {
  return authDriverName() === "supabase" ? supabaseAuthDriver(opts) : betterAuthDriver(opts.siteUrl);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- テストでは応答の JSON を形を決めずに読む
async function call(url: string, init: RequestInit & { apikey?: string; token?: string; cookie?: string; json?: unknown }): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init.apikey) headers.apikey = init.apikey;
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.cookie) headers.Cookie = init.cookie;
  const res = await fetch(url, { method: init.method ?? "POST", headers, body: init.json === undefined ? undefined : JSON.stringify(init.json) });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${init.method ?? "POST"} ${new URL(url).pathname} → ${res.status}: ${text.slice(0, 300)}`);
  return body;
}

export function supabaseAuthDriver({ url, anonKey, serviceRoleKey }: SupabaseAuthOptions): AuthDriver {
  const auth = `${url.replace(/\/+$/, "")}/auth/v1`;

  async function passwordToken(c: Credentials): Promise<string> {
    const r = await call(`${auth}/token?grant_type=password`, { apikey: anonKey, json: { email: c.email, password: c.password } });
    return r.access_token as string;
  }

  async function verifyTotp(token: string, factorId: string, secret: string): Promise<string> {
    const challenge = await call(`${auth}/factors/${factorId}/challenge`, { apikey: anonKey, token, json: {} });
    const verified = await call(`${auth}/factors/${factorId}/verify`, {
      apikey: anonKey, token, json: { challenge_id: challenge.id, code: await freshTotp(secret) },
    });
    return verified.access_token as string;
  }

  return {
    async createUser(c) {
      if (!serviceRoleKey) throw new Error("createUser には service role の鍵が要ります");
      const r = await call(`${auth}/admin/users`, {
        apikey: serviceRoleKey, token: serviceRoleKey,
        json: { email: c.email, password: c.password, email_confirm: true, user_metadata: { full_name: c.displayName } },
      });
      return r.id as string;
    },

    async enrollTotp(c) {
      const token = await passwordToken(c);
      const factor = await call(`${auth}/factors`, { apikey: anonKey, token, json: { factor_type: "totp", friendly_name: "test" } });
      const secret = factor.totp.secret as string;
      await verifyTotp(token, factor.id, secret);
      return secret;
    },

    async bearer(c, opts) {
      const token = await passwordToken(c);
      if (!opts?.aal2) return token;
      const user = await call(`${auth}/user`, { method: "GET", apikey: anonKey, token });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- テストでは応答の JSON を形を決めずに読む
      const factor = (user.factors ?? []).find((f: any) => f.factor_type === "totp" && f.status === "verified");
      if (!factor) throw new Error("TOTP が登録されていません");
      return verifyTotp(token, factor.id, c.totpSecret!);
    },

    async cookie(c, opts) {
      // Web と同じライブラリでログインして、書かれた Cookie を集める(Cookie の形式を自分で組み立てない)
      const jar = new Map<string, string>();
      const client = createServerClient(url, anonKey, {
        cookieOptions: { name: authCookieName(url) },
        cookies: {
          getAll: () => [...jar].map(([name, value]) => ({ name, value })),
          setAll: (list) => { for (const { name, value } of list) { if (value) jar.set(name, value); else jar.delete(name); } },
        },
      });
      const { error } = await client.auth.signInWithPassword({ email: c.email, password: c.password });
      if (error) throw error;
      if (opts?.aal2) {
        const { data } = await client.auth.mfa.listFactors();
        const factor = data?.totp.find((f) => f.status === "verified");
        if (!factor) throw new Error("TOTP が登録されていません");
        const { error: e2 } = await client.auth.mfa.challengeAndVerify({ factorId: factor.id, code: await freshTotp(c.totpSecret!) });
        if (e2) throw e2;
      }
      return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    },
  };
}

/**
 * Better Auth(ストアの Web)でログインする。アプリと同じ /api/v1/auth/*(GoTrue と同じ形)と、
 * ブラウザと同じ /api/auth/*(Better Auth の Cookie)を使う。ローカルは AUTH_AUTOCONFIRM=true なので、作ったユーザーはすぐログインできる。
 */
export function betterAuthDriver(siteUrl: string): AuthDriver {
  const base = siteUrl.replace(/\/+$/, "");
  const compat = `${base}/api/v1/auth`;

  async function passwordToken(c: Credentials): Promise<string> {
    const r = await call(`${compat}/token?grant_type=password`, { json: { email: c.email, password: c.password } });
    return r.access_token as string;
  }

  /** challenge → verify(Bearer か Cookie のどちらか)。2段階認証の登録の ID はユーザーの ID */
  async function verifyTotp(auth: { token?: string; cookie?: string }, factorId: string, secret: string): Promise<void> {
    const challenge = await call(`${compat}/factors/${factorId}/challenge`, { ...auth, json: {} });
    await call(`${compat}/factors/${factorId}/verify`, { ...auth, json: { challenge_id: challenge.id, code: await freshTotp(secret) } });
  }

  async function verifiedFactorId(auth: { token?: string; cookie?: string }): Promise<string> {
    const user = await call(`${compat}/user`, { method: "GET", ...auth });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- テストでは応答の JSON を形を決めずに読む
    const factor = (user.factors ?? []).find((f: any) => f.factor_type === "totp" && f.status === "verified");
    if (!factor) throw new Error("TOTP が登録されていません");
    return factor.id as string;
  }

  async function sessionCookie(c: Credentials): Promise<string> {
    const res = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ email: c.email, password: c.password }),
    });
    if (!res.ok) throw new Error(`POST /api/auth/sign-in/email → ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const cookies = res.headers.getSetCookie().map((v) => v.split(";")[0]).filter((v) => !v.endsWith("="));
    if (!cookies.length) throw new Error("ログインの Cookie が返りませんでした");
    return cookies.join("; ");
  }

  return {
    async createUser(c) {
      // 表示名(name)を渡すため、Better Auth の新規登録(ブラウザと同じ口)を使う。アプリの signup は tests/api/flows/auth.test.ts で確かめる
      const res = await fetch(`${base}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: base },
        body: JSON.stringify({ email: c.email, password: c.password, name: c.displayName }),
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`POST /api/auth/sign-up/email → ${res.status}: ${text.slice(0, 300)}`);
      return JSON.parse(text).user.id as string;
    },

    async enrollTotp(c) {
      const cookie = await sessionCookie(c);
      const factor = await call(`${compat}/factors`, { cookie, json: { factor_type: "totp", friendly_name: "test" } });
      const secret = factor.totp.secret as string;
      await verifyTotp({ cookie }, factor.id, secret);
      return secret;
    },

    async bearer(c, opts) {
      const token = await passwordToken(c);
      if (opts?.aal2) await verifyTotp({ token }, await verifiedFactorId({ token }), c.totpSecret!);
      return token;
    },

    async cookie(c, opts) {
      const cookie = await sessionCookie(c);
      if (opts?.aal2) await verifyTotp({ cookie }, await verifiedFactorId({ cookie }), c.totpSecret!);
      return cookie;
    },
  };
}
