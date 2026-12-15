import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { jsonObjectFrom } from "kysely/helpers/postgres";
import { withDb, isUuid } from "@/lib/db";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";
import { audit } from "@/lib/moderation";
import { env } from "@/lib/env";
import { notifyDeveloperManualRelease } from "@/lib/notify";

const Body = z.object({ action: z.enum(["publish", "reject", "unpublish"]) });

class ReleaseDecisionError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * リリースの承認・却下・公開停止。
 * 公開時は DB トリガーが署名鍵の固定/一致を検証し、違反すれば例外になる(その内容をそのまま返す)。
 * リリース更新とアプリ公開の更新を単一トランザクションで行い、停止中(suspended)アプリは自動で公開に戻さない。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;

  const { id } = await params;
  if (!isUuid(id)) return jsonError("リクエストが不正です", 400);
  const body = await parseJsonBody(request, Body);
  if (!body.success) return jsonError("リクエストが不正です", 400);

  try {
    const { action } = body.data;
    const outcome = await withDb(async (trx) => {
      const release = await trx
        .selectFrom("app_releases")
        .select((eb) => [
          "app_releases.id",
          "app_releases.status",
          "app_releases.app_id",
          "app_releases.version_name",
          "app_releases.version_code",
          jsonObjectFrom(
            eb
              .selectFrom("apps")
              .select(["apps.status", "apps.name", "apps.package_name", "apps.developer_id"])
              .whereRef("apps.id", "=", "app_releases.app_id"),
          ).as("apps"),
        ])
        .where("app_releases.id", "=", id)
        .executeTakeFirst();
      if (!release) throw new ReleaseDecisionError("リリースが見つかりません", 404);

      let update: { status: "published" | "rejected" | "approved"; reviewed_by?: string };
      if (action === "publish") {
        if (!["scanned", "approved"].includes(release.status)) {
          throw new ReleaseDecisionError("検査が完了したリリースだけ公開できます", 409);
        }
        update = { status: "published", reviewed_by: auth.admin.id };
      } else if (action === "reject") {
        if (release.status === "published") throw new ReleaseDecisionError("公開中のリリースは先に公開停止してください", 409);
        update = { status: "rejected", reviewed_by: auth.admin.id };
      } else {
        if (release.status !== "published") throw new ReleaseDecisionError("公開中のリリースではありません", 409);
        update = { status: "approved" };
      }

      try {
        await trx.updateTable("app_releases").set(update).where("id", "=", id).execute();
      } catch (error) {
        // トリガーの例外(署名鍵不一致など)はトランザクションをロールバックしつつ利用者に分かる文言で返す
        throw new ReleaseDecisionError(error instanceof Error ? error.message : String(error), 422);
      }

      // リリースを公開したら、アプリ自体もまだ非公開(draft/unpublished)なら合わせて公開する。
      // ただし運営が停止(suspended)したアプリを誤って公開へ戻さない。
      const app = release.apps;
      if (action === "publish" && app && app.status !== "published" && app.status !== "suspended") {
        try {
          await trx.updateTable("apps").set({ status: "published" }).where("id", "=", release.app_id).execute();
        } catch (appError) {
          throw new ReleaseDecisionError(appError instanceof Error ? appError.message : String(appError), 422);
        }
      }

      let contactEmail: string | null = null;
      if ((action === "publish" || action === "reject") && app?.developer_id) {
        const dev = await trx
          .selectFrom("developers")
          .select(["contact_email"])
          .where("user_id", "=", app.developer_id)
          .executeTakeFirst();
        contactEmail = dev?.contact_email ?? null;
      }

      return {
        appId: release.app_id,
        from: release.status,
        versionName: release.version_name ?? null,
        versionCode: release.version_code ?? null,
        appName: app?.name ?? "",
        packageName: app?.package_name ?? "",
        contactEmail,
      };
    });

    await audit(auth.admin, `release.${action}`, "app_release", id, { app_id: outcome.appId, from: outcome.from });
    if (action === "publish" || action === "reject") {
      await notifyDeveloperManualRelease(outcome.contactEmail, {
        appId: outcome.appId,
        appName: outcome.appName,
        packageName: outcome.packageName,
        versionName: outcome.versionName,
        versionCode: outcome.versionCode,
        action,
        siteUrl: env.siteUrl(),
      });
    }
    return jsonOk({ ok: true });
  } catch (e) {
    if (e instanceof ReleaseDecisionError) return jsonError(e.message, e.status);
    return internalError(e);
  }
}
