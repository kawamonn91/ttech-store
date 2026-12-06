import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { auth } from "./auth";
import { withDb } from "./db";
import { env } from "./env";

/**
 * アプリ向けの、Supabase Auth(GoTrue)と同じ形のログインの API(/api/v1/auth/*)の共通部分。
 * 中身は Better Auth。トークンは Better Auth のセッションのトークン(署名つき。Bearer でそのまま使える)。
 * 更新のトークン(refresh_token)は同じ値で、期限は使うたびに Better Auth が延ばす。
 */

/** GoTrue と同じ形のエラー。アプリは error_code・msg・error_description・error を読む */
export function gotrueError(status: number, errorCode: string, message: string): NextResponse {
  const error = status === 400 && /credentials|grant|refresh/.test(errorCode) ? "invalid_grant" : errorCode;
  return NextResponse.json(
    { error, error_description: message, msg: message, error_code: errorCode, code: status },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export const ERR = {
  invalidCredentials: () => gotrueError(400, "invalid_credentials", "メールアドレスかパスワードが正しくありません"),
  userBanned: () => gotrueError(400, "user_banned", "このアカウントは利用停止中です"),
  emailNotConfirmed: () => gotrueError(400, "email_not_confirmed", "メールアドレスの確認が済んでいません。届いたメールのリンクを開いてください"),
  refreshNotFound: () => gotrueError(400, "refresh_token_not_found", "ログインの期限が切れました。もう一度ログインしてください"),
  noAuth: () => gotrueError(401, "no_authorization", "ログインしてください"),
  rateLimited: () => gotrueError(429, "over_request_rate_limit", "試行の回数が多すぎます。しばらく待ってからやり直してください"),
  mfaFailed: () => gotrueError(422, "mfa_verification_failed", "確認コードが正しくありません"),
  mfaExpired: () => gotrueError(422, "mfa_challenge_expired", "確認コードの有効期限が切れました。もう一度やり直してください"),
  insufficientAal: () => gotrueError(403, "insufficient_aal", "2段階認証を済ませてから操作してください"),
  factorNotFound: () => gotrueError(404, "mfa_factor_not_found", "2段階認証の登録が見つかりません"),
  validation: (message: string) => gotrueError(400, "validation_failed", message),
};

export interface CompatSession {
  token: string;
  sessionId: string;
  userId: string;
  email: string;
  aal: "aal1" | "aal2";
  expiresAt: Date;
}

/** Bearer のトークン(か Cookie)から、有効で BAN されていないセッションを得る */
export async function sessionFromHeaders(h: Headers): Promise<CompatSession | null> {
  const found = await auth()
    .api.getSession({ headers: h })
    .catch(() => null);
  if (!found) return null;
  const profile = await withDb((trx) => trx.selectFrom("profiles").select("banned_at").where("id", "=", found.user.id).executeTakeFirst());
  if (profile?.banned_at) return null;
  const token = bearerToken(h) ?? cookieToken(h) ?? "";
  return {
    token,
    sessionId: found.session.id,
    userId: found.user.id,
    email: found.user.email,
    aal: (found.session as { aal?: string }).aal === "aal2" ? "aal2" : "aal1",
    expiresAt: new Date(found.session.expiresAt),
  };
}

export function sessionFromToken(token: string): Promise<CompatSession | null> {
  return sessionFromHeaders(new Headers({ authorization: `Bearer ${token}` }));
}

/** 要求のセッション。Bearer があればそれだけを見る(Cookie と混ぜない)。無ければ Cookie(Web の画面から使う) */
export function sessionFromRequest(request: Request): Promise<CompatSession | null> {
  const token = bearerToken(request.headers);
  if (token) return sessionFromToken(token);
  const cookie = request.headers.get("cookie");
  return cookie ? sessionFromHeaders(new Headers({ cookie })) : Promise.resolve(null);
}

export function bearerToken(h: Headers): string | null {
  return h.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || null;
}

function cookieToken(h: Headers): string | null {
  const m = (h.get("cookie") ?? "").match(/(?:^|;\s*)(?:__Secure-)?better-auth\.session_token=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}

/** Better Auth の応答の set-auth-token(Bearer で使うトークン) */
export function tokenFromHeaders(h: Headers | undefined | null): string | null {
  const v = h?.get("set-auth-token");
  return v ? decodeURIComponent(v) : null;
}

export interface FactorJson {
  id: string;
  friendly_name: string;
  factor_type: "totp";
  status: "verified" | "unverified";
  created_at: string;
  updated_at: string;
}

/** 2段階認証の登録(1人1つ。ID はユーザーの ID) */
export async function factorsOf(userId: string): Promise<FactorJson[]> {
  const row = await withDb((trx) => trx.selectFrom("mfa_totp").select(["verified_at", "created_at"]).where("user_id", "=", userId).executeTakeFirst());
  if (!row) return [];
  const created = new Date(row.created_at).toISOString();
  return [
    {
      id: userId,
      friendly_name: "TOTP",
      factor_type: "totp",
      status: row.verified_at ? "verified" : "unverified",
      created_at: created,
      updated_at: row.verified_at ? new Date(row.verified_at).toISOString() : created,
    },
  ];
}

export async function userJson(userId: string, email: string) {
  const u = await withDb((trx) => trx.selectFrom("ba_user").select(["emailVerified", "createdAt", "updatedAt"]).where("id", "=", userId).executeTakeFirst());
  return {
    id: userId,
    aud: "authenticated",
    role: "authenticated",
    email,
    email_confirmed_at: u?.emailVerified ? new Date(u.updatedAt).toISOString() : null,
    created_at: u ? new Date(u.createdAt).toISOString() : null,
    factors: await factorsOf(userId),
  };
}

/** セッションの応答(ログイン・更新・TOTP の確認で返す) */
export async function sessionJson(s: CompatSession) {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = Math.floor(s.expiresAt.getTime() / 1000);
  return {
    access_token: s.token,
    token_type: "bearer",
    expires_in: Math.max(0, expiresAt - now),
    expires_at: expiresAt,
    refresh_token: s.token,
    user: await userJson(s.userId, s.email),
  };
}

/** 受け取ったトークンで新しいセッションを読み直し、セッションの応答を返す */
export async function sessionResponseForToken(token: string, status = 200): Promise<NextResponse | null> {
  const s = await sessionFromToken(token);
  if (!s) return null;
  return NextResponse.json(await sessionJson(s), { status, headers: { "Cache-Control": "no-store" } });
}

/** Google の IDトークンの nonce。アプリは元の値を送ってくるが、トークンに入っているのは SHA-256(16進) */
export function hashNonce(nonce: string): string {
  return createHash("sha256").update(nonce).digest("hex");
}

// ---------------------------------------------------------------- TOTP の challenge(DB に保存しない)
const CHALLENGE_TTL_SECONDS = 5 * 60;

function sign(payload: string): string {
  return createHmac("sha256", env.betterAuthSecret()).update(`mfa-challenge:${payload}`).digest("base64url");
}

export function createChallenge(userId: string, sessionId: string, now = Date.now()): { id: string; expires_at: number } {
  const exp = Math.floor(now / 1000) + CHALLENGE_TTL_SECONDS;
  const payload = Buffer.from(JSON.stringify({ u: userId, s: sessionId, e: exp })).toString("base64url");
  return { id: `${payload}.${sign(payload)}`, expires_at: exp };
}

/** challenge_id を確かめる。"ok"・"expired"・"invalid"(署名違い・別の人やセッションのもの) */
export function checkChallenge(id: string, userId: string, sessionId: string, now = Date.now()): "ok" | "expired" | "invalid" {
  const [payload, sig] = id.split(".");
  if (!payload || !sig) return "invalid";
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return "invalid";
  let data: { u?: string; s?: string; e?: number };
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return "invalid";
  }
  if (data.u !== userId || data.s !== sessionId) return "invalid";
  if (typeof data.e !== "number" || data.e * 1000 < now) return "expired";
  return "ok";
}

/** Better Auth の APIError の code(無ければ null) */
export function apiErrorCode(e: unknown): string | null {
  const body = (e as { body?: { code?: unknown } } | null)?.body;
  return typeof body?.code === "string" ? body.code : null;
}

/** 本文の JSON(壊れていれば空のオブジェクト) */
export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const v = await request.json().catch(() => null);
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}
