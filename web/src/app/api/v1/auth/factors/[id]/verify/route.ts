import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { ERR, checkChallenge, factorsOf, readBody, sessionFromRequest, sessionJson, str } from "@/lib/gotrue-compat";
import { internalError } from "@/lib/http";
import { confirmEnrollment, markSessionAal2, verifyCode } from "@/lib/mfa";
import { TOTP_IP_LIMIT, TOTP_LIMIT, clientIp, isLimited, recordFailure } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/auth/factors/{id}/verify: { challenge_id, code }。
 * 正しければ(登録の途中なら確認済みにして)このセッションを aal2 にし、セッションの応答を返す。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionFromRequest(request);
    if (!s) return ERR.noAuth();
    const { id } = await params;
    const factor = id === s.userId ? (await factorsOf(s.userId))[0] : undefined;
    if (!factor) return ERR.factorNotFound();

    const key = `totp:${s.userId}`;
    const ipKey = `totp:ip:${clientIp(request)}`;
    if (isLimited(key, TOTP_LIMIT) || (env.authRateLimit() && isLimited(ipKey, TOTP_IP_LIMIT))) return ERR.rateLimited();
    const body = await readBody(request);
    const challengeId = str(body.challenge_id);
    const code = str(body.code);
    if (!challengeId || !code) return ERR.validation("challenge_id と code が必要です");
    const check = checkChallenge(challengeId, s.userId, s.sessionId);
    if (check === "expired") return ERR.mfaExpired();
    if (check === "invalid") return ERR.mfaFailed();

    const ok = factor.status === "verified" ? await verifyCode(s.userId, code) : await confirmEnrollment(s.userId, code);
    if (!ok) {
      recordFailure(key, TOTP_LIMIT);
      if (env.authRateLimit()) recordFailure(ipKey, TOTP_IP_LIMIT);
      return ERR.mfaFailed();
    }
    await markSessionAal2(s.sessionId);
    return NextResponse.json(await sessionJson({ ...s, aal: "aal2" }), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return internalError(e);
  }
}
