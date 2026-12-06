import { sql } from "kysely";
import { asService } from "@/lib/db";
import { asDiaryUser, noContent, readJson, reportInput, withDiaryUser } from "@/lib/diary-api";
import { jsonError } from "@/lib/http";
import { notifyAdmin } from "@/lib/notify";

/** 自分がその投稿をすでに報告しているか(報告は1つの投稿に1回。2回目は関数が何もしない) */
function findMyReport(reporterId: string, entryId: string) {
  return asService((trx) =>
    trx.selectFrom("diary_reports").select("id").where("reporter_id", "=", reporterId).where("entry_id", "=", entryId).executeTakeFirst(),
  );
}

/**
 * 投稿を運営に報告する(関数 diary_report_entry。見えない投稿・自分の投稿は関数が断る)。
 * 新しく報告が入ったときだけ、運営に通知を送る(前は DB のトリガーが送っていた)。
 */
export async function POST(request: Request) {
  return withDiaryUser(request, async (user) => {
    const parsed = reportInput.safeParse(await readJson(request));
    if (!parsed.success) return jsonError("リクエストが不正です", 400);
    const { entry_id, reason, detail } = parsed.data;
    const before = await findMyReport(user.id, entry_id);
    await asDiaryUser(user, (trx) => sql`select public.diary_report_entry_as(${user.id}, ${entry_id}, ${reason}, ${detail ?? null})`.execute(trx));
    if (!before) {
      const created = await findMyReport(user.id, entry_id);
      if (created) await notifyAdmin("diary_report", created.id);
    }
    return noContent();
  });
}
