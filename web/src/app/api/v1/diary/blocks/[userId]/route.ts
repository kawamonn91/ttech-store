import { noContent, withDiaryUser } from "@/lib/diary-api";
import { isUuid, withDb } from "@/lib/db";

/** ブロックを解除する */
export async function DELETE(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  return withDiaryUser(request, async (user) => {
    const { userId } = await params;
    if (isUuid(userId)) {
      await withDb((trx) => trx.deleteFrom("diary_blocks").where("blocker_id", "=", user.id).where("blocked_id", "=", userId).execute());
    }
    return noContent();
  });
}
