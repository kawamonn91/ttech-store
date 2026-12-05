import { sql } from "kysely";
import { asDiaryUser, noContent, readJson, reportInput, withDiaryUser } from "@/lib/diary-api";
import { jsonError } from "@/lib/http";

/** 投稿を運営に報告する(関数 diary_report_entry。見えない投稿・自分の投稿は関数が断る) */
export async function POST(request: Request) {
  return withDiaryUser(request, async (user) => {
    const parsed = reportInput.safeParse(await readJson(request));
    if (!parsed.success) return jsonError("リクエストが不正です", 400);
    const { entry_id, reason, detail } = parsed.data;
    await asDiaryUser(user, (trx) => sql`select public.diary_report_entry(${entry_id}, ${reason}, ${detail ?? null})`.execute(trx));
    return noContent();
  });
}
