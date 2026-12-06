import { freshTotp } from "./totp";

/**
 * ログインの口。API テストとスモークテストは、ログインをこのインターフェース越しにだけ使う。
 * ストアの /api/v1/auth(アプリと同じ)と /api/auth(ブラウザと同じ)を使う。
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

export function authDriver(opts: { siteUrl: string }): AuthDriver {
  return betterAuthDriver(opts.siteUrl);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- テストでは応答の JSON を形を決めずに読む
async function call(url: string, init: RequestInit & { token?: string; cookie?: string; json?: unknown }): Promise<any> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  if (init.cookie) headers.Cookie = init.cookie;
  const res = await fetch(url, { method: init.method ?? "POST", headers, body: init.json === undefined ? undefined : JSON.stringify(init.json) });
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(`${init.method ?? "POST"} ${new URL(url).pathname} → ${res.status}: ${text.slice(0, 300)}`);
  return body;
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
