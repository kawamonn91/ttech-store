import { NextResponse } from "next/server";
import { ERR, sessionFromRequest, userJson } from "@/lib/gotrue-compat";
import { internalError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** GET /api/v1/auth/user: { id, email, factors, ... }。aal(このセッションが2段階認証済みか)は GoTrue に無い項目で、Web の画面が使う */
export async function GET(request: Request) {
  try {
    const s = await sessionFromRequest(request);
    if (!s) return ERR.noAuth();
    return NextResponse.json({ ...(await userJson(s.userId, s.email)), aal: s.aal });
  } catch (e) {
    return internalError(e);
  }
}
