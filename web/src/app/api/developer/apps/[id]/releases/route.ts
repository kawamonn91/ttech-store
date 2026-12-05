import { DEVELOPER_LIMITS } from "@/lib/app-rules";
import { asService } from "@/lib/db";
import { appSuspendedResponse, CreateReleaseBody, firstIssue, loadOwnApp, requireDeveloper } from "@/lib/developer";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";
import { presignUpload, UPLOAD_URL_TTL_SECONDS, uploadKey } from "@/lib/r2";

/**
 * 新しいバージョンのアップロードを始める。APK を R2 へ直接アップロードするための署名付きURLを返す。
 * 1人あたり、24時間に作れるリリース数に上限がある(検査・配信の負荷と、悪用の防止のため)。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireDeveloper();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id: appId } = await params;

  const body = await parseJsonBody(request, CreateReleaseBody);
  if (!body.success) return jsonError(firstIssue(body.error), 400);

  try {
    const releaseId = crypto.randomUUID();
    const key = uploadKey(appId, releaseId);
    const problem = await asService(async (trx) => {
      const app = await loadOwnApp(trx, appId, user.id);
      if (!app) return jsonError("アプリが見つかりません", 404);
      if (app.status === "suspended") return appSuspendedResponse();

      // 直近24時間に、自分の全アプリで作ったリリースの数
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const { count } = await trx
        .selectFrom("app_releases")
        .select((eb) => eb.fn.countAll<number>().as("count"))
        .where("app_id", "in", (eb) => eb.selectFrom("apps").select("id").where("developer_id", "=", user.id))
        .where("created_at", ">=", since)
        .executeTakeFirstOrThrow();
      if (Number(count) >= DEVELOPER_LIMITS.maxReleasesPerDay) {
        return jsonError(`アップロードできるのは、24時間に${DEVELOPER_LIMITS.maxReleasesPerDay}回までです。しばらくしてからお試しください`, 429, { code: "rate_limited" });
      }

      await trx
        .insertInto("app_releases")
        .values({ id: releaseId, app_id: appId, apk_key: key, release_notes: body.data.releaseNotes, status: "uploaded" })
        .execute();
      return null;
    });
    if (problem) return problem;

    return jsonOk({
      releaseId,
      uploadUrl: await presignUpload(key),
      maxBytes: DEVELOPER_LIMITS.maxApkBytes,
      expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
    });
  } catch (e) {
    return internalError(e);
  }
}
