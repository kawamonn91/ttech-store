import { NextResponse } from "next/server";
import { ERR, createChallenge, factorsOf, sessionFromRequest } from "@/lib/gotrue-compat";
import { internalError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/factors/{id}/challenge: { id: challenge_id, expires_at }(5分。DB に保存しない) */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionFromRequest(request);
    if (!s) return ERR.noAuth();
    const { id } = await params;
    if (id !== s.userId || (await factorsOf(s.userId)).length === 0) return ERR.factorNotFound();
    const challenge = createChallenge(s.userId, s.sessionId);
    return NextResponse.json({ id: challenge.id, type: "totp", expires_at: challenge.expires_at });
  } catch (e) {
    return internalError(e);
  }
}
