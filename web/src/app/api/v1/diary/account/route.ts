import { sql } from "kysely";
import { asService } from "@/lib/db";
import { asDiaryUser, noContent, withDiaryUser } from "@/lib/diary-api";
import { jsonError } from "@/lib/http";
import { deleteObject, listKeys, mediaKey } from "@/lib/r2";

/**
 * アカウントと、それに紐づくすべてのデータを消す(関数 diary_delete_account_as。開発者・管理者は関数が断る)。
 * 写真は DB からは消せないので先に消し、失敗したらアカウントは消さない(ファイルだけが残るのを避けるため)。
 */
export async function DELETE(request: Request) {
  return withDiaryUser(request, async (user) => {
    // 消せないアカウントなら、写真に触る前に断る(写真だけ消えてアカウントが残るのを防ぐ)
    const blocker = await asService(async (trx) => {
      const profile = await trx.selectFrom("profiles").select("role").where("id", "=", user.id).executeTakeFirst();
      if (profile?.role !== "user") return jsonError("管理者・開発者のアカウントは、アプリからは削除できません", 400);
      const { count } = await trx.selectFrom("apps").select((eb) => eb.fn.countAll<number>().as("count")).where("developer_id", "=", user.id).executeTakeFirstOrThrow();
      if (Number(count)) return jsonError("作成したアプリが残っています。先にアプリを削除するか運営にご相談ください", 409);
      return null;
    });
    if (blocker) return blocker;

    const folder = `diary/${user.id}`;
    try {
      for (const key of await listKeys(mediaKey("diary-media", `${folder}/`))) await deleteObject(key);
    } catch (e) {
      console.error("diary account photos delete failed", e);
      return jsonError("写真を削除できませんでした。時間をおいてもう一度お試しください", 500);
    }
    await asDiaryUser(user, (trx) => sql`select public.diary_delete_account_as(${user.id})`.execute(trx));
    return noContent();
  });
}
