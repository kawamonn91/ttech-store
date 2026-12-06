import { withDb } from "@/lib/db";
import { withDiaryUser } from "@/lib/diary-api";
import { jsonError, jsonOk } from "@/lib/http";

/** 自分の公開プロフィール(表示名と友達コード) */
export async function GET(request: Request) {
  return withDiaryUser(request, async (user) => {
    const me = await withDb((trx) =>
      trx.selectFrom("diary_public_profiles").select(["id", "display_name", "friend_code"]).where("id", "=", user.id).executeTakeFirst(),
    );
    if (!me) return jsonError("プロフィールが見つかりません", 404);
    return jsonOk(me);
  });
}
