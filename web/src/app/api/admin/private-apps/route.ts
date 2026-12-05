import { requireAdmin } from "@/lib/admin";
import { adminError } from "@/lib/admin-api";
import { listPrivateApps } from "@/lib/admin-queries";
import { jsonOk } from "@/lib/http";

/** 管理者専用アプリ(公開カタログには出ない)と、その最新リリース。マイページのダウンロード欄で使う */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;
  try {
    return jsonOk({ items: await listPrivateApps() });
  } catch (e) {
    return adminError(e);
  }
}
