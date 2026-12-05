import { asService } from "@/lib/db";
import { internalError, jsonError, jsonOk } from "@/lib/http";
import { currentUserFromCookies } from "@/lib/current-user";

/**
 * 本人によるアカウント削除。公開中/審査中のアプリが残っている開発者は、
 * 先にアプリを整理してもらう(意図せずアプリが宙に浮くのを防ぐため)。
 */
export async function POST() {
  const user = await currentUserFromCookies();
  if (!user) return jsonError("ログインしてください", 401);

  try {
    const { count } = await asService((trx) =>
      trx.selectFrom("apps").select((eb) => eb.fn.countAll<number>().as("count")).where("developer_id", "=", user.id).executeTakeFirstOrThrow(),
    );
    if (Number(count)) return jsonError("作成したアプリが残っています。先にアプリを削除するか運営にご相談ください", 409);

    // ba_user を消すと、セッション・ログインの方法・TOTP・profiles 以下が外部キーで一緒に消える
    await asService((trx) => trx.deleteFrom("ba_user").where("id", "=", user.id).execute());
    return jsonOk({ ok: true });
  } catch (e) {
    return internalError(e);
  }
}
