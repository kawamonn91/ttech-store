import { requireAdmin } from "@/lib/admin";
import { adminError } from "@/lib/admin-api";
import { getOverview } from "@/lib/admin-queries";
import { jsonOk } from "@/lib/http";

/** 管理アプリのホーム: 全サービスの件数のまとめ */
export async function GET(request: Request) {
  const auth = await requireAdmin(request);
  if ("response" in auth) return auth.response;
  try {
    return jsonOk(await getOverview());
  } catch (e) {
    return adminError(e);
  }
}
