import { NextResponse } from "next/server";
import { ERR, gotrueError, readBody, sessionFromRequest } from "@/lib/gotrue-compat";
import { internalError } from "@/lib/http";
import { startEnrollment } from "@/lib/mfa";

export const dynamic = "force-dynamic";

/** POST /api/v1/auth/factors: TOTP の登録を始める(確認は factors/{id}/challenge → verify) */
export async function POST(request: Request) {
  try {
    const s = await sessionFromRequest(request);
    if (!s) return ERR.noAuth();
    const body = await readBody(request);
    if (body.factor_type !== "totp") return ERR.validation("factor_type は totp だけに対応しています");
    try {
      const { secret, uri, qrSvgDataUrl } = await startEnrollment(s.userId, s.email);
      return NextResponse.json({ id: s.userId, type: "totp", friendly_name: "TOTP", totp: { qr_code: qrSvgDataUrl, secret, uri } });
    } catch (e) {
      if (e instanceof Error && e.message.includes("登録済み")) {
        return gotrueError(422, "mfa_verified_factor_exists", "2段階認証は登録済みです。登録し直すときは、先に解除してください");
      }
      throw e;
    }
  } catch (e) {
    return internalError(e);
  }
}
