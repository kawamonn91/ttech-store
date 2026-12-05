import { asService } from "@/lib/db";
import { ERR, sessionFromRequest } from "@/lib/gotrue-compat";
import { internalError } from "@/lib/http";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/logout: このセッションを消す */
export async function POST(request: Request) {
  try {
    const s = await sessionFromRequest(request);
    if (!s) return ERR.noAuth();
    await asService((trx) => trx.deleteFrom("ba_session").where("id", "=", s.sessionId).execute());
    return new Response(null, { status: 204 });
  } catch (e) {
    return internalError(e);
  }
}
