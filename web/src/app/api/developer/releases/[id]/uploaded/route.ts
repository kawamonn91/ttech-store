import { jsonObjectFrom } from "kysely/helpers/postgres";
import { asService, isUuid } from "@/lib/db";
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
  const { user } = auth;
  const { id } = await params;
  if (!isUuid(id)) return jsonError("リリースが見つかりません", 404);

  try {
    const release = await asService((trx) =>
      trx
        .selectFrom("app_releases")
        .select((eb) => [
          "app_releases.id",
          "app_releases.app_id",
          "app_releases.apk_key",
          "app_releases.status",
          jsonObjectFrom(eb.selectFrom("apps").select(["apps.id", "apps.developer_id", "apps.status"]).whereRef("apps.id", "=", "app_releases.app_id")).as("app"),
        ])
        .where("app_releases.id", "=", id)
        .executeTakeFirst(),
    );
    const app = release?.app ?? null;
    // 他人のリリースは、存在しないものと同じに見せる
    if (!release || !app || app.developer_id !== user.id) return jsonError("リリースが見つかりません", 404);
    if (app.status === "suspended") return appSuspendedResponse();

    return await finalizeUploadedRelease(release);
  } catch (e) {
    return internalError(e);
  }
}
