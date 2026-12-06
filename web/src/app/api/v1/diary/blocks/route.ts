import { sql } from "kysely";
import { z } from "zod";
import { asDiaryUser, noContent, readJson, uuidSchema, withDiaryUser } from "@/lib/diary-api";
import { jsonError, jsonOk } from "@/lib/http";

/** 自分がブロックしている人(新しい順) */
export async function GET(request: Request) {
  return withDiaryUser(request, async (user) => {
    const rows = await asDiaryUser(user, (trx) =>
      trx.selectFrom("diary_blocks").select(["blocked_id", "created_at"]).where("blocker_id", "=", user.id).orderBy("created_at", "desc").execute(),
    );
    return jsonOk(rows);
  });
}

const Body = z.object({ user_id: uuidSchema });

/** ブロックする(友達関係も消える。関数 diary_block_user_as) */
export async function POST(request: Request) {
  return withDiaryUser(request, async (user) => {
    const parsed = Body.safeParse(await readJson(request));
    if (!parsed.success) return jsonError("リクエストが不正です", 400);
    await asDiaryUser(user, (trx) => sql`select public.diary_block_user_as(${user.id}, ${parsed.data.user_id})`.execute(trx));
    return noContent();
  });
}
