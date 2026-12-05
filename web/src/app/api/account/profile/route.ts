import { z } from "zod";
import { currentUserFromCookies } from "@/lib/current-user";
import { asUser } from "@/lib/db";
import { internalError, jsonError, jsonOk, parseJsonBody } from "@/lib/http";

// 前後の空白を除いて 1〜60 文字(マイページの入力欄の maxLength と同じ)
const Body = z.object({ display_name: z.string().trim().min(1).max(60) });

/** 本人の表示名を変える。RLS(profiles_update_self)がそのまま効くので、BAN 中は1行も更新されず 403 */
export async function PATCH(request: Request) {
  const user = await currentUserFromCookies();
  if (!user) return jsonError("ログインしてください", 401);

  const body = await parseJsonBody(request, Body);
  if (!body.success) return jsonError("ユーザーネームは1〜60文字で入力してください", 400);

  try {
    const result = await asUser(user, (trx) =>
      trx.updateTable("profiles").set({ display_name: body.data.display_name }).where("id", "=", user.id).executeTakeFirst(),
    );
    if (!Number(result?.numUpdatedRows ?? 0)) return jsonError("更新できませんでした", 403);
    return jsonOk({ ok: true });
  } catch (e) {
    return internalError(e);
  }
}
