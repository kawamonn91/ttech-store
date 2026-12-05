import { sql } from "kysely";
import { asDiaryUser, withDiaryUser } from "@/lib/diary-api";
import { isUuid } from "@/lib/db";
import { jsonError, jsonOk } from "@/lib/http";

/**
 * 他の人の公開プロフィール。
 *  - friend_code=XXXX: 友達コードの完全一致で探す(0件か1件。関数 diary_find_by_friend_code)
 *  - ids=<uuid>,<uuid>: 表示名をまとめて引く(最大200件。友達コードは返さない)
 */
export async function GET(request: Request) {
  return withDiaryUser(request, async (user) => {
    const url = new URL(request.url);
    const code = url.searchParams.get("friend_code");
    if (code !== null) {
      const rows = await asDiaryUser(user, async (trx) =>
        (await sql<{ id: string; display_name: string; friend_code: string }>`select id, display_name, friend_code from public.diary_find_by_friend_code(${code.trim().toUpperCase()})`.execute(trx)).rows,
      );
      return jsonOk(rows);
    }
    const idsParam = url.searchParams.get("ids");
    if (idsParam !== null) {
      const ids = [...new Set(idsParam.split(",").map((s) => s.trim().toLowerCase()).filter(isUuid))].slice(0, 200);
      if (ids.length === 0) return jsonOk([]);
      const rows = await asDiaryUser(user, (trx) => trx.selectFrom("diary_public_profiles").select(["id", "display_name"]).where("id", "in", ids).execute());
      return jsonOk(rows);
    }
    return jsonError("friend_code か ids を指定してください", 400);
  });
}
