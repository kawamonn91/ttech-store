import { asDiaryUser, noContent, withDiaryUser } from "@/lib/diary-api";
import { isUuid } from "@/lib/db";

/** 自分の投稿を消す。消えた行が0でも 204(PostgREST の頃と同じ。他人の投稿は RLS で消えない) */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDiaryUser(request, async (user) => {
    const { id } = await params;
    if (!isUuid(id)) return noContent();
    await asDiaryUser(user, (trx) => trx.deleteFrom("diary_entries").where("id", "=", id).execute());
    return noContent();
  });
}
