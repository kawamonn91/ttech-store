import { z } from "zod";
import { asDiaryUser, created, readJson, uuidSchema, withDiaryUser } from "@/lib/diary-api";
import { jsonError, jsonOk } from "@/lib/http";
import { diaryBlockedBetween } from "@/lib/authz";

/** 自分が関わる友達関係。status=accepted なら承認済みだけ(id・requester_id・addressee_id) */
export async function GET(request: Request) {
  return withDiaryUser(request, async (user) => {
    const accepted = new URL(request.url).searchParams.get("status") === "accepted";
    const rows = await asDiaryUser(user, (trx) => {
      const mine = trx.selectFrom("diary_friendships").where((eb) => eb.or([eb("requester_id", "=", user.id), eb("addressee_id", "=", user.id)]));
      if (accepted) return mine.select(["id", "requester_id", "addressee_id"]).where("status", "=", "accepted").execute();
      return mine.selectAll().orderBy("created_at", "desc").execute();
    });
    return jsonOk(rows);
  });
}

const Body = z.object({ addressee_id: uuidSchema });

/** 友達申請を送る(requester_id はログイン中のユーザー) */
export async function POST(request: Request) {
  return withDiaryUser(request, async (user) => {
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return jsonError("リクエストが不正です", 400);
    // ブロックの関係がある相手には申請できない(RLS の diary_friendships_insert と同じく、拒否 = 403)
    const blocked = await asDiaryUser(user, async (trx) => {
      const row = await trx.selectNoFrom(diaryBlockedBetween(user.id, parsed.data.addressee_id).as("b")).executeTakeFirstOrThrow();
      if (row.b) return true;
      await trx.insertInto("diary_friendships").values({ requester_id: user.id, addressee_id: parsed.data.addressee_id }).execute();
      return false;
    });
    if (blocked) return jsonError("この操作はできません", 403);
    return created();
  });
}
