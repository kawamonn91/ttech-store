import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { DEVELOPER_LIMITS } from "@/lib/app-rules";
import { withDb, isUuid } from "@/lib/db";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";
import { presignUpload, UPLOAD_URL_TTL_SECONDS, uploadKey } from "@/lib/r2";

const Body = z.object({ releaseNotes: z.string().max(DEVELOPER_LIMITS.maxReleaseNotes).default("") });
const MAX_APK_BYTES = DEVELOPER_LIMITS.maxApkBytes;

/** 新しいリリースを作り、APK を R2 のアップロード用キー(uploadKey)へ直接アップロードするための署名付きURLを返す */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  const { id: appId } = await params;
  if (!isUuid(appId)) return jsonError("リクエストが不正です", 400);

  const body = await parseJsonBody(request, Body);
  if (!body.success) return jsonError("リクエストが不正です", 400);

  try {
    const releaseId = crypto.randomUUID();
    const key = uploadKey(appId, releaseId);
    const found = await withDb(async (trx) => {
      const app = await trx.selectFrom("apps").select("id").where("id", "=", appId).executeTakeFirst();
      if (!app) return false;
      await trx
        .insertInto("app_releases")
        .values({ id: releaseId, app_id: appId, apk_key: key, release_notes: body.data.releaseNotes, status: "uploaded" })
        .execute();
      return true;
    });
    if (!found) return jsonError("アプリが見つかりません", 404);

    return jsonOk({
      releaseId,
      uploadUrl: await presignUpload(key),
      maxBytes: MAX_APK_BYTES,
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    });
  } catch (e) {
    return internalError(e);
  }
}
