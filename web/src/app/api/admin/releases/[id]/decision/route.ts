import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { jsonObjectFrom } from "kysely/helpers/postgres";
import { asService, isUuid } from "@/lib/db";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";

const Body = z.object({ action: z.enum(["publish", "reject", "unpublish"]) });

/**
 * リリースの承認・却下・公開停止。
 * 公開時は DB トリガーが署名鍵の固定/一致を検証し、違反すれば例外になる(その内容をそのまま返す)。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  const { id } = await params;
  if (!isUuid(id)) return jsonError("リクエストが不正です", 400);
  const body = await parseJsonBody(request, Body);
  if (!body.success) return jsonError("リクエストが不正です", 400);

  try {
    const release = await asService((trx) =>
      trx
        .selectFrom("app_releases")
        .select((eb) => [
          "app_releases.id",
          "app_releases.status",
          "app_releases.app_id",
          jsonObjectFrom(eb.selectFrom("apps").select("apps.status").whereRef("apps.id", "=", "app_releases.app_id")).as("apps"),
        ])
        .where("app_releases.id", "=", id)
        .executeTakeFirst(),
    );
    if (!release) return jsonError("リリースが見つかりません", 404);

    const { action } = body.data;
    let update: { status: "published" | "rejected" | "approved"; reviewed_by?: string };
    if (action === "publish") {
      if (!["scanned", "approved"].includes(release.status)) {
        return jsonError("検査が完了したリリースだけ公開できます", 409);
      }
      update = { status: "published", reviewed_by: auth.admin.id };
    } else if (action === "reject") {
      if (release.status === "published") return jsonError("公開中のリリースは先に公開停止してください", 409);
      update = { status: "rejected", reviewed_by: auth.admin.id };
    } else {
      if (release.status !== "published") return jsonError("公開中のリリースではありません", 409);
      update = { status: "approved" };
    }

    try {
      await asService((trx) => trx.updateTable("app_releases").set(update).where("id", "=", id).execute());
    } catch (error) {
      // トリガーの例外(署名鍵不一致など)は利用者に分かる文言で返す
      return jsonError(error instanceof Error ? error.message : String(error), 422);
    }

    // リリースを公開したら、アプリ自体もまだ非公開なら合わせて公開する(マイページ・管理コンソールどちらの
    // 承認操作も、これ1回で完結させるため)
    const app = release.apps;
    if (action === "publish" && app && app.status !== "published") {
      try {
        await asService((trx) => trx.updateTable("apps").set({ status: "published" }).where("id", "=", release.app_id).execute());
      } catch (appError) {
        return jsonError(appError instanceof Error ? appError.message : String(appError), 422);
      }
    }

    return jsonOk({ ok: true });
  } catch (e) {
    return internalError(e);
  }
}
