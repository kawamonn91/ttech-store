import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { withDb } from "@/lib/db";
import { env } from "@/lib/env";
import { ERR, apiErrorCode, gotrueError, hashNonce, readBody, sessionResponseForToken, str, tokenFromHeaders } from "@/lib/gotrue-compat";
import { internalError } from "@/lib/http";
import { PASSWORD_IP_LIMIT, PASSWORD_LIMIT, clientIp, isLimited, recordFailure } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** そのメールアドレスのユーザーが BAN 中か(ログインに失敗したあとで、理由を知らせるため) */
async function bannedByEmail(email: string): Promise<boolean> {
  const row = await withDb((trx) =>
    trx
      .selectFrom("ba_user")
      .innerJoin("profiles", "profiles.id", "ba_user.id")
      .select("profiles.banned_at")
      .where((eb) => eb(eb.fn("lower", ["ba_user.email"]), "=", email.toLowerCase()))
      .executeTakeFirst(),
  );
  return Boolean(row?.banned_at);
}

async function passwordGrant(body: Record<string, unknown>, ip: string): Promise<NextResponse> {
  const email = str(body.email);
  const password = str(body.password);
  if (!email || !password) return ERR.validation("メールアドレスとパスワードを入力してください");
  const key = `pw:${email.toLowerCase()}`;
  const ipKey = `pw:ip:${ip}`;
  if (isLimited(key, PASSWORD_LIMIT) || (env.authRateLimit() && isLimited(ipKey, PASSWORD_IP_LIMIT))) return ERR.rateLimited();
  try {
    const { headers, response } = await auth().api.signInEmail({ body: { email, password }, returnHeaders: true });
    const token = tokenFromHeaders(headers) ?? response.token;
    const res = token ? await sessionResponseForToken(token) : null;
    return res ?? ERR.invalidCredentials();
  } catch (e) {
    const code = apiErrorCode(e);
    if (code === "INVALID_EMAIL_OR_PASSWORD" || code === "INVALID_EMAIL" || code === "INVALID_PASSWORD") {
      recordFailure(key, PASSWORD_LIMIT);
      if (env.authRateLimit()) recordFailure(ipKey, PASSWORD_IP_LIMIT);
      return ERR.invalidCredentials();
    }
    if (code === "EMAIL_NOT_VERIFIED") return ERR.emailNotConfirmed();
    // パスワードは合っていたが、セッションを作れなかった(BAN 中はフックがセッションを作らせない)
    if (await bannedByEmail(email)) return ERR.userBanned();
    return internalError(e);
  }
}

async function idTokenGrant(body: Record<string, unknown>): Promise<NextResponse> {
  const idToken = str(body.id_token);
  const nonce = str(body.nonce);
  if (body.provider !== "google") return ERR.validation("provider は google だけに対応しています");
  // nonce が無いと Better Auth は照合を飛ばす(使い回された IDトークンでログインできてしまう)ので、必ず求める
  if (!idToken || !nonce) return ERR.validation("id_token と nonce が必要です");
  try {
    const { headers, response } = await auth().api.signInSocial({
      body: { provider: "google", idToken: { token: idToken, nonce: hashNonce(nonce) } },
      returnHeaders: true,
    });
    const token = tokenFromHeaders(headers) ?? ("token" in response && typeof response.token === "string" ? response.token : null);
    const res = token ? await sessionResponseForToken(token) : null;
    if (res) return res;
  } catch (e) {
    const code = apiErrorCode(e);
    if (!code) return internalError(e);
  }
  return gotrueError(400, "bad_id_token", "Google のログインを確かめられませんでした。もう一度やり直してください");
}

async function refreshGrant(body: Record<string, unknown>): Promise<NextResponse> {
  const token = str(body.refresh_token);
  if (!token) return ERR.refreshNotFound();
  return (await sessionResponseForToken(token)) ?? ERR.refreshNotFound();
}

/** POST /api/v1/auth/token?grant_type=password|id_token|refresh_token(GoTrue と同じ形) */
export async function POST(request: Request) {
  const grant = new URL(request.url).searchParams.get("grant_type");
  const body = await readBody(request);
  try {
    if (grant === "password") return await passwordGrant(body, clientIp(request));
    if (grant === "id_token") return await idTokenGrant(body);
    if (grant === "refresh_token") return await refreshGrant(body);
    return gotrueError(400, "unsupported_grant_type", "grant_type が正しくありません");
  } catch (e) {
    return internalError(e);
  }
}
