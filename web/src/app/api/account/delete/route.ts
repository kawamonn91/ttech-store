import { withDb } from "@/lib/db";
import { internalError, jsonError, jsonOk } from "@/lib/http";
import { currentUserFromCookies } from "@/lib/current-user";
import { deleteObject, listKeys, mediaKey } from "@/lib/r2";

/**
 * 本人によるアカウント削除。公開中/審査中のアプリが残っている開発者は、
 * 先にアプリを整理してもらう(意図せずアプリが宙に浮くのを防ぐため)。
 * R2 上の日記写真も合わせて削除し、アプリ確認とユーザー削除を単一トランザクションで行う。
 */
export async function POST() {
  const user = await currentUserFromCookies();
  if (!user) return jsonError("ログインしてください", 401);

  try {
    const precheck = await withDb(async (trx) => {
      const profile = await trx.selectFrom("profiles").select("role").where("id", "=", user.id).executeTakeFirst();
      if (profile?.role === "admin") return "admin" as const;
      const { count } = await trx.selectFrom("apps").select((eb) => eb.fn.countAll<number>().as("count")).where("developer_id", "=", user.id).executeTakeFirstOrThrow();
      return Number(count) ? ("has_apps" as const) : null;
    });
    if (precheck === "admin") return jsonError("管理者アカウントは削除できません", 400);
    if (precheck === "has_apps") return jsonError("作成したアプリが残っています。先にアプリを削除するか運営にご相談ください", 409);

    // 写真は DB 外部キーでは消えないため先に R2 から消す（消せないままアカウントだけ消して孤立ファイルにしない）
    const keys = await listKeys(mediaKey("diary-media", `diary/${user.id}/`));
    for (const key of keys) await deleteObject(key);

    // 再度権限とアプリ件数を同一トランザクションで確認しつつ ba_user を消す（profiles 以下は外部キーで一緒に消える）
    const blocked = await withDb(async (trx) => {
      const profile = await trx.selectFrom("profiles").select("role").where("id", "=", user.id).executeTakeFirst();
      if (profile?.role === "admin") return "admin" as const;
      const recheck = await trx.selectFrom("apps").select((eb) => eb.fn.countAll<number>().as("count")).where("developer_id", "=", user.id).executeTakeFirstOrThrow();
      if (Number(recheck.count)) return "has_apps" as const;
      await trx.deleteFrom("ba_user").where("id", "=", user.id).execute();
      return null;
    });
    if (blocked === "admin") return jsonError("管理者アカウントは削除できません", 400);
    if (blocked === "has_apps") return jsonError("作成したアプリが残っています。先にアプリを削除するか運営にご相談ください", 409);
    return jsonOk({ ok: true });
  } catch (e) {
    return internalError(e);
  }
}
