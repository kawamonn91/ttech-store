import { z } from "zod";
import { requireAdmin } from "@/lib/admin";
import { addAppMedia, removeScreenshot } from "@/lib/app-media";
import { DEVELOPER_LIMITS } from "@/lib/app-rules";
import { withDb, isUuid } from "@/lib/db";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";

const appColumns = ["id", "icon_path", "screenshots"] as const;

/**
 * 管理者によるアイコン・スクリーンショットの追加(multipart: kind = icon | screenshot, file = 画像)。
 * 開発者と同じ検査(PNG への作り直し・大きさの上限)を通して R2 に置く。所有者は問わない。
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonError("アプリが見つかりません", 404);

  const form = await request.formData().catch(() => null);
  const kind = form?.get("kind");
  const file = form?.get("file");
  if ((kind !== "icon" && kind !== "screenshot") || !(file instanceof File)) return jsonError("リクエストが不正です", 400);
  if (file.size > DEVELOPER_LIMITS.maxImageBytes) return jsonError("画像は3MB以下にしてください", 400);

  try {
    const result = await withDb(async (trx) => {
      const app = await trx.selectFrom("apps").select(appColumns).where("id", "=", id).executeTakeFirst();
      if (!app) return { error: "アプリが見つかりません", status: 404 };
      return addAppMedia(trx, app, kind, file);
    });
    if ("error" in result) return jsonError(result.error, result.status);
    return jsonOk({ ok: true, path: result.path });
  } catch (e) {
    return internalError(e);
  }
}

const DeleteBody = z.object({ path: z.string().min(1).max(300) });

/** スクリーンショットを1枚外し、R2 からも消す */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;
  const { id } = await params;
  if (!isUuid(id)) return jsonError("アプリが見つかりません", 404);
  const body = await parseJsonBody(request, DeleteBody);
  if (!body.success) return jsonError("リクエストが不正です", 400);

  try {
    const result = await withDb(async (trx) => {
      const app = await trx.selectFrom("apps").select(appColumns).where("id", "=", id).executeTakeFirst();
      if (!app) return { error: "アプリが見つかりません", status: 404 };
      return removeScreenshot(trx, app, body.data.path);
    });
    if ("error" in result) return jsonError(result.error, result.status);
    return jsonOk({ ok: true });
  } catch (e) {
    return internalError(e);
  }
}
