import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { env } from "@/lib/env";
import { ERR, apiErrorCode, gotrueError, readBody, sessionResponseForToken, str, tokenFromHeaders } from "@/lib/gotrue-compat";
import { internalError } from "@/lib/http";
import { SIGNUP_IP_LIMIT, clientIp, isLimited, recordFailure } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/signup(GoTrue と同じ形)。確認メールが要る設定では、ユーザーの情報だけを返す */
export async function POST(request: Request) {
  const ipKey = `signup:ip:${clientIp(request)}`;
  if (env.authRateLimit()) {
    if (isLimited(ipKey, SIGNUP_IP_LIMIT)) return ERR.rateLimited();
    recordFailure(ipKey, SIGNUP_IP_LIMIT);
  }
  const body = await readBody(request);
  const email = str(body.email);
  const password = str(body.password);
  if (!email || !password) return ERR.validation("メールアドレスとパスワードを入力してください");
  try {
    const { headers, response } = await auth().api.signUpEmail({ body: { email, password, name: "" }, returnHeaders: true });
    if (env.authAutoconfirm()) {
      const token = tokenFromHeaders(headers) ?? response.token;
      const res = token ? await sessionResponseForToken(token) : null;
      if (res) return res;
    }
    return NextResponse.json(
      { id: response.user.id, email: response.user.email, confirmation_sent_at: new Date().toISOString() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const code = apiErrorCode(e);
    if (code?.startsWith("USER_ALREADY_EXISTS")) return gotrueError(422, "user_already_exists", "このメールアドレスは登録済みです");
    if (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG") return gotrueError(422, "weak_password", "パスワードは8文字以上にしてください");
    if (code === "INVALID_EMAIL") return ERR.validation("メールアドレスの形が正しくありません");
    return internalError(e);
  }
}
