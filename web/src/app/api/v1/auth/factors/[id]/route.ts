import { NextResponse } from "next/server";
import { ERR, factorsOf, sessionFromRequest } from "@/lib/gotrue-compat";
import { internalError } from "@/lib/http";
import { removeTotp } from "@/lib/mfa";

export const dynamic = "force-dynamic";

/** DELETE /api/v1/auth/factors/{id}: TOTP を解除する。確認済みのものは aal2 のセッションでだけ */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const s = await sessionFromRequest(request);
    if (!s) return ERR.noAuth();
    const { id } = await params;
    const factor = id === s.userId ? (await factorsOf(s.userId))[0] : undefined;
    if (!factor) return ERR.factorNotFound();
    if (factor.status === "verified" && s.aal !== "aal2") return ERR.insufficientAal();
    await removeTotp(s.userId);
    return NextResponse.json({ id });
  } catch (e) {
    return internalError(e);
  }
}
