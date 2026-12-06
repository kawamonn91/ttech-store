import { noContent, withDiaryUser } from "@/lib/diary-api";
import { isUuid, withDb } from "@/lib/db";
import { deleteObject, mediaKey } from "@/lib/r2";

/** 自分の投稿を消す。消えた行が0でも 204(PostgREST の頃と同じ。他人の投稿は消さない)。添付写真も R2 から消す */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDiaryUser(request, async (user) => {
    const { id } = await params;
    if (!isUuid(id)) return noContent();
    const deleted = await withDb((trx) =>
      trx.deleteFrom("diary_entries").where("id", "=", id).where("user_id", "=", user.id).returning("photo_path").executeTakeFirst(),
    );
    if (deleted?.photo_path) {
      await deleteObject(mediaKey("diary-media", deleted.photo_path)).catch((e) => console.warn("diary photo delete failed", e));
    }
    return noContent();
  });
}
