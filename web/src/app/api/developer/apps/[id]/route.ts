import { asService } from "@/lib/db";
import { appSuspendedResponse, categoryExists, firstIssue, loadOwnApp, nameProblem, requireDeveloper, UpdateAppBody } from "@/lib/developer";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";

/** 自分のアプリの掲載内容(名前・説明・カテゴリ)を更新する。パッケージ名・状態・アイコン等は、この経路では変えられない */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireDeveloper();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  const body = await parseJsonBody(request, UpdateAppBody);
  if (!body.success) return jsonError(firstIssue(body.error), 400);
  const input = body.data;
  if (input.name !== undefined) {
    const problem = nameProblem(input.name);
    if (problem) return jsonError(problem, 400);
  }

  try {
    return await asService(async (trx) => {
      const app = await loadOwnApp(trx, id, user.id);
      if (!app) return jsonError("アプリが見つかりません", 404);
      if (app.status === "suspended") return appSuspendedResponse();
      if (input.categoryId && !(await categoryExists(trx, input.categoryId))) return jsonError("カテゴリが見つかりません", 400);

      const patch: { name?: string; short_desc?: string; description?: string; category_id?: number | null } = {};
      if (input.name !== undefined) patch.name = input.name;
      if (input.shortDesc !== undefined) patch.short_desc = input.shortDesc;
      if (input.description !== undefined) patch.description = input.description;
      if (input.categoryId !== undefined) patch.category_id = input.categoryId;
      if (Object.keys(patch).length > 0) await trx.updateTable("apps").set(patch).where("id", "=", id).where("developer_id", "=", user.id).execute();
      return jsonOk({ ok: true });
    });
  } catch (e) {
    return internalError(e);
  }
}
