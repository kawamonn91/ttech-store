import { z } from "zod";
import { noContent, readJson, withDiaryUser } from "@/lib/diary-api";
import { isUuid, withDb } from "@/lib/db";
import { jsonError } from "@/lib/http";

const Body = z.object({ status: z.enum(["accepted", "declined"]) });

/** 届いた友達申請に答える。更新できた行が0なら 404(申請した側は自分で承認できない) */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDiaryUser(request, async (user) => {
    const { id } = await params;
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return jsonError("リクエストが不正です", 400);
    if (!isUuid(id)) return jsonError("友達申請が見つかりません", 404);
    const result = await withDb((trx) =>
      trx
        .updateTable("diary_friendships")
        .set({ status: parsed.data.status, responded_at: new Date().toISOString() })
        .where("id", "=", id)
        .where("addressee_id", "=", user.id)
        .where("status", "=", "pending")
        .executeTakeFirst(),
    );
    if (!Number(result?.numUpdatedRows ?? 0)) return jsonError("友達申請が見つかりません", 404);
    return noContent();
  });
}

/** 友達関係(申請中を含む)を消す */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return withDiaryUser(request, async (user) => {
    const { id } = await params;
    if (isUuid(id)) await withDb((trx) => trx
            .deleteFrom("diary_friendships")
            .where("id", "=", id)
            .where((eb) => eb.or([eb("requester_id", "=", user.id), eb("addressee_id", "=", user.id)]))
            .execute());
    return noContent();
  });
}
