import { readFileSync } from "node:fs";
import { authDriver, authDriverName } from "./auth-driver";
import { readLocalEnv } from "./env";
import { FIXTURES_FILE, setupFixtures, type Fixtures, type PersonaKey } from "./fixtures";

export const BASE_URL = "http://127.0.0.1:3100";

let cached: Fixtures | null = null;
const sessions = new Map<string, string>();

/** tests/.fixtures.json の中身 */
export function fixtures(): Fixtures {
  cached ??= JSON.parse(readFileSync(FIXTURES_FILE, "utf8")) as Fixtures;
  return cached;
}

/** データを最初から作り直す(データを壊すテストの前に呼ぶ) */
export async function resetFixtures(): Promise<Fixtures> {
  const before = cached?.personas.adminTotp.id;
  cached = await setupFixtures();
  if (cached.personas.adminTotp.id !== before) sessions.clear();
  // TOTP つきの管理者は残して使い回すので、そのログイン状態も残す
  for (const key of [...sessions.keys()]) if (!key.startsWith("adminTotp:")) sessions.delete(key);
  return cached;
}

export function localAuthDriver() {
  const env = readLocalEnv();
  return authDriver({ url: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY, siteUrl: BASE_URL });
}

/** 人物のトークンか Cookie(同じ人物・同じ方法の結果は覚えておく) */
export async function credential(persona: PersonaKey, via: "bearer" | "cookie", aal2 = false, opts: { fresh?: boolean } = {}): Promise<string> {
  const fx = fixtures();
  if (persona === "banned") return via === "bearer" ? fx.bannedSession.bearer : fx.bannedSession.cookie;
  const key = `${persona}:${via}:${aal2}`;
  // 2段階認証を済ませると、同じ人のパスワードだけのセッション(aal1)は認証サーバーが無効にする。
  // そのため TOTP つきの管理者の aal1 は覚えずに、毎回ログインし直す
  const reusable = !opts.fresh && !(persona === "adminTotp" && !aal2);
  const hit = reusable ? sessions.get(key) : undefined;
  if (hit) return hit;
  const driver = localAuthDriver();
  const p = fx.personas[persona];
  const value = via === "bearer" ? await driver.bearer(p, { aal2 }) : await driver.cookie(p, { aal2 });
  if (reusable) sessions.set(key, value);
  return value;
}

export interface ApiOptions {
  method?: string;
  persona?: PersonaKey;
  via?: "bearer" | "cookie";
  aal2?: boolean;
  body?: unknown;
  headers?: Record<string, string>;
  redirect?: RequestRedirect;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- テストでは応答の JSON を形を決めずに読む
export interface ApiResult { status: number; json: any; text: string; headers: Headers }

export async function api(path: string, opts: ApiOptions = {}): Promise<ApiResult> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.persona) {
    const via = opts.via ?? "bearer";
    const value = await credential(opts.persona, via, opts.aal2);
    if (via === "bearer") headers.Authorization = `Bearer ${value}`;
    else headers.Cookie = value;
  }
  let body: BodyInit | undefined;
  if (opts.body instanceof Uint8Array || typeof opts.body === "string") body = opts.body as BodyInit;
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers["Content-Type"] ??= "application/json";
  }
  const res = await fetch(`${BASE_URL}${path}`, { method: opts.method ?? "GET", headers, body, redirect: opts.redirect ?? "manual" });
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- テストでは応答の JSON を形を決めずに読む
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}

/**
 * PostgREST に「その人として」読むときのヘッダー(Web の API の応答の形を PostgREST と比べるテスト用)。
 * Supabase Auth のときは本人のトークン(RLS が効く)。Better Auth のトークンは PostgREST では使えないので、
 * service role の鍵で読む(呼ぶ側が本人の行だけに絞る条件を付けている)。
 */
export async function postgrestHeadersAs(persona: PersonaKey): Promise<Record<string, string>> {
  const env = readLocalEnv();
  if (authDriverName() === "supabase") {
    return { apikey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, Authorization: `Bearer ${await credential(persona, "bearer")}` };
  }
  return { apikey: env.SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}` };
}
