import { requireAdmin } from "@/lib/admin";
import { asService, isUuid } from "@/lib/db";
import { internalError, jsonError } from "@/lib/http";
import { finalizeUploadedRelease } from "@/lib/release-upload";

/**
 * アップロード完了の通知（管理者用）。
 * 共通処理 finalizeUploadedRelease で uploadKey → apkKey へ安全に複製・確定し、APK検査を起動する。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  const { id } = await params;
  if (!isUuid(id)) return jsonError("リクエストが不正です", 400);

  try {
    const release = await asService((trx) =>
      trx.selectFrom("app_releases").select(["id", "app_id", "apk_key", "status"]).where("id", "=", id).executeTakeFirst(),
    );
    if (!release) return jsonError("リリースが見つかりません", 404);

    return await finalizeUploadedRelease(release);
  } catch (e) {
    return internalError(e);
  }
}
