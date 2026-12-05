import { first, isUuid } from "@/lib/db";
import { appSuspendedResponse, requireDeveloper } from "@/lib/developer";
import { internalError, jsonError } from "@/lib/http";
import { finalizeUploadedRelease } from "@/lib/release-upload";

/**
 * APKのアップロード完了の通知。
 * 共通処理 finalizeUploadedRelease で uploadKey → apkKey へ安全に複製・確定し、APK検査を起動する。
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireDeveloper();
  if ("response" in auth) return auth.response;
  const { user, svc } = auth;
  const { id } = await params;
  if (!isUuid(id)) return jsonError("リリースが見つかりません", 404);

  try {
    const { data } = await svc
      .from("app_releases")
      .select("id, app_id, apk_key, status, app:apps(id, developer_id, status)")
      .eq("id", id)
      .maybeSingle();
    type AppRef = { developer_id: string; status: string };
    const release = data as { id: string; app_id: string; apk_key: string; status: string; app: AppRef | AppRef[] | null } | null;
    const app = first(release?.app);
    // 他人のリリースは、存在しないものと同じに見せる
    if (!release || !app || app.developer_id !== user.id) return jsonError("リリースが見つかりません", 404);
    if (app.status === "suspended") return appSuspendedResponse();

    return await finalizeUploadedRelease(svc, release);
  } catch (e) {
    return internalError(e);
  }
}
