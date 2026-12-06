import { withDiaryUser } from "@/lib/diary-api";
import { isUuid, withDb } from "@/lib/db";
import { env } from "@/lib/env";
import { jsonError, jsonOk } from "@/lib/http";
import { FRIEND_CODE_LIMIT, isLimited, recordFailure } from "@/lib/rate-limit";

/**
 * 他の人の公開プロフィール。
 *  - friend_code=XXXX: 友達コードの完全一致で探す(0件か1件。BAN 中の人は diary_public_profiles に出ない)
 *  - ids=<uuid>,<uuid>: 表示名をまとめて引く(最大200件。友達コードは返さない)
 */
export async function GET(request: Request) {
  return withDiaryUser(request, async (user) => {
    const url = new URL(request.url);
    const code = url.searchParams.get("friend_code");
    if (code !== null) {
      if (env.authRateLimit()) {
        const key = `fc:${user.id}`;
        if (isLimited(key, FRIEND_CODE_LIMIT)) return jsonError("検索の回数が多すぎます。しばらく待ってからやり直してください", 429);
        recordFailure(key, FRIEND_CODE_LIMIT);
      }
      const rows = await withDb(async (trx) =>
        {
        const c = code.trim().toUpperCase();
        if (!c) return [];
        return trx.selectFrom("diary_public_profiles").select(["id", "display_name", "friend_code"]).where("friend_code", "=", c).limit(1).execute();
      },
      );
      return jsonOk(rows);
    }
    const idsParam = url.searchParams.get("ids");
    if (idsParam !== null) {
      const ids = [...new Set(idsParam.split(",").map((s) => s.trim().toLowerCase()).filter(isUuid))].slice(0, 200);
      if (ids.length === 0) return jsonOk([]);
      const rows = await withDb((trx) => trx.selectFrom("diary_public_profiles").select(["id", "display_name"]).where("id", "in", ids).execute());
      return jsonOk(rows);
    }
    return jsonError("friend_code か ids を指定してください", 400);
  });
}
