import { asService } from "@/lib/db";
import { z } from "zod";
import { appSuspendedResponse, loadOwnApp, requireDeveloper } from "@/lib/developer";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";

const Body = z.object({ visible: z.boolean() });

/**
 * 自分のアプリの公開・非公開を切り替える。公開できるのは、公開済みのリリースがあるアプリだけ。
 * 非公開にしても、すでにインストールした人のアプリはそのまま動く(ストアの一覧・配信から外れる)。
 * 運営に停止されたアプリは、ここからは変えられない。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireDeveloper();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  const body = await parseJsonBody(request, Body);
  if (!body.success) return jsonError("リクエストが不正です", 400);

  try {
    return await asService(async (trx) => {
      const app = await loadOwnApp(trx, id, user.id);
      if (!app) return jsonError("アプリが見つかりません", 404);
      if (app.status === "suspended") return appSuspendedResponse();

      if (body.data.visible) {
        const published = await trx.selectFrom("app_releases").select("id").where("app_id", "=", id).where("status", "=", "published").limit(1).executeTakeFirst();
        if (!published) {
          return jsonError("公開できるリリースがまだありません。APKをアップロードして、審査を通してください", 409);
        }
      }
      const status = body.data.visible ? "published" : "draft";
      await trx.updateTable("apps").set({ status }).where("id", "=", id).where("developer_id", "=", user.id).execute();
      return jsonOk({ ok: true, status });
    });
  } catch (e) {
    return internalError(e);
  }
}
