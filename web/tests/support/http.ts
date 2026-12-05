import { readFileSync } from "node:fs";
import { authDriver } from "./auth-driver";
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
  cached = await setupFixtures();
  sessions.clear();
  return cached;
}

export function localAuthDriver() {
  const env = readLocalEnv();
  return authDriver({ url: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY, serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY });
}

/** 人物のトークンか Cookie(同じ人物・同じ方法の結果は覚えておく) */
export async function credential(persona: PersonaKey, via: "bearer" | "cookie", aal2 = false): Promise<string> {
  const fx = fixtures();
  if (persona === "banned") return via === "bearer" ? fx.bannedSession.bearer : fx.bannedSession.cookie;
  const key = `${persona}:${via}:${aal2}`;
  const hit = sessions.get(key);
  if (hit) return hit;
  const driver = localAuthDriver();
  const p = fx.personas[persona];
  const value = via === "bearer" ? await driver.bearer(p, { aal2 }) : await driver.cookie(p, { aal2 });
  sessions.set(key, value);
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
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, json, text, headers: res.headers };
}
