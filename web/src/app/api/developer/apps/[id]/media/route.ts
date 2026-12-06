import { z } from "zod";
import { DEVELOPER_LIMITS } from "@/lib/app-rules";
import { addAppMedia, removeScreenshot } from "@/lib/app-media";
import { withDb } from "@/lib/db";
import { appSuspendedResponse, loadOwnApp, requireDeveloper } from "@/lib/developer";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";

/**
 * アイコン・スクリーンショットの追加(multipart: kind = icon | screenshot, file = 画像)。
 * 画像は検査してPNGに作り直してから R2 に保存する(lib/app-media.ts)。アイコンは置き換え、スクリーンショットは最大8枚まで追加できる。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireDeveloper();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  const form = await request.formData().catch(() => null);
  const kind = form?.get("kind");
  const file = form?.get("file");
  if ((kind !== "icon" && kind !== "screenshot") || !(file instanceof File)) return jsonError("リクエストが不正です", 400);
  if (file.size > DEVELOPER_LIMITS.maxImageBytes) return jsonError(`画像は ${DEVELOPER_LIMITS.maxImageBytes / 1024 / 1024}MB 以下にしてください`, 413);

  try {
    const result = await withDb(async (trx) => {
      const app = await loadOwnApp(trx, id, user.id);
      if (!app) return { error: "アプリが見つかりません", status: 404 };
      if (app.status === "suspended") return "suspended" as const;
      return addAppMedia(trx, app, kind, file);
    });
    if (result === "suspended") return appSuspendedResponse();
    if ("error" in result) return jsonError(result.error, result.status);
    return jsonOk({ ok: true, path: result.path });
  } catch (e) {
    return internalError(e);
  }
}

const DeleteBody = z.object({ path: z.string().min(1).max(300) });

/** スクリーンショットを1枚削除する(自分のアプリのフォルダにあるものだけ) */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireDeveloper();
  if ("response" in auth) return auth.response;
  const { user } = auth;
  const { id } = await params;

  const body = await parseJsonBody(request, DeleteBody);
  if (!body.success) return jsonError("リクエストが不正です", 400);

  try {
    const result = await withDb(async (trx) => {
      const app = await loadOwnApp(trx, id, user.id);
      if (!app) return { error: "アプリが見つかりません", status: 404 };
      if (app.status === "suspended") return "suspended" as const;
      return removeScreenshot(trx, app, body.data.path);
    });
    if (result === "suspended") return appSuspendedResponse();
    if ("error" in result) return jsonError(result.error, result.status);
    return jsonOk({ ok: true });
  } catch (e) {
    return internalError(e);
  }
}
