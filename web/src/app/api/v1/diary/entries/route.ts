import { withDb } from "@/lib/db";
import { sql } from "kysely";
import { created, entryInput, readJson, restoreInput, withDiaryUser } from "@/lib/diary-api";
import { jsonError, jsonOk } from "@/lib/http";
import { diaryEntryVisibleTo } from "@/lib/authz";

/**
 * 日記の投稿の一覧。scope=timeline(既定): 見える投稿すべて(公開範囲は authz.ts の diaryEntryVisibleTo)。scope=mine: 自分の投稿だけ。
 * 行は diary_entries の全列(PostgREST の select=* と同じ形)。
 */
export async function GET(request: Request) {
  return withDiaryUser(request, async (user) => {
    const url = new URL(request.url);
    const scope = url.searchParams.get("scope") ?? "timeline";
    if (scope !== "timeline" && scope !== "mine") return jsonError("リクエストが不正です", 400);
    const limitParam = Number(url.searchParams.get("limit") ?? 100);
    const limit = Number.isInteger(limitParam) ? Math.min(Math.max(limitParam, 1), 200) : 100;

    const rows = await withDb((trx) => {
      if (scope === "mine") return trx.selectFrom("diary_entries").selectAll().where("user_id", "=", user.id).orderBy("entry_date", "desc").execute();
      return trx.selectFrom("diary_entries").selectAll().where(diaryEntryVisibleTo(user.id)).orderBy("entry_date", "desc").orderBy("created_at", "desc").limit(limit).execute();
    });
    return jsonOk(rows);
  });
}

/** 投稿する。user_id はログイン中のユーザー(送られてきても使わない) */
export async function POST(request: Request) {
  return withDiaryUser(request, async (user) => {
    const parsed = entryInput(user.id).safeParse(await readJson(request));
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "リクエストが不正です", 400);
    const e = parsed.data;
    await withDb((trx) =>
      trx
        .insertInto("diary_entries")
        .values({ id: e.id, user_id: user.id, body: e.body, visibility: e.visibility, photo_path: e.photo_path ?? null, mentioned_user_ids: e.mentioned_user_ids })
        .execute(),
    );
    return created();
  });
}

/** バックアップからの書き戻し。同じ id の行は上書きする(何度実行しても重複しない) */
export async function PUT(request: Request) {
  return withDiaryUser(request, async (user) => {
    const parsed = restoreInput(user.id).safeParse(await readJson(request));
    if (!parsed.success) return jsonError(parsed.error.issues[0]?.message ?? "リクエストが不正です", 400);
    if (parsed.data.length === 0) return jsonOk({});
    const ids = parsed.data.map((e) => e.id);
    if (new Set(ids).size !== ids.length) return jsonError("同じ ID の投稿が重複しています", 400);

    // 所有者チェックと書き戻しを1つのトランザクションで行い、更新条件にも本人の user_id を強制する
    const forbidden = await withDb(async (trx) => {
      const othersRow = await trx
        .selectFrom("diary_entries")
        .select("id")
        .where("id", "in", ids)
        .where("user_id", "<>", user.id)
        .limit(1)
        .executeTakeFirst();
      if (othersRow) return true;
      await trx
        .insertInto("diary_entries")
        .values(
          parsed.data.map((e) => ({
            id: e.id,
            user_id: user.id,
            entry_date: e.entry_date,
            body: e.body,
            visibility: e.visibility,
            photo_path: e.photo_path ?? null,
            mentioned_user_ids: e.mentioned_user_ids,
          })),
        )
        .onConflict((oc) =>
          oc
            .column("id")
            .doUpdateSet({
              entry_date: sql`excluded.entry_date`,
              body: sql`excluded.body`,
              photo_path: sql`excluded.photo_path`,
              visibility: sql`excluded.visibility`,
              mentioned_user_ids: sql`excluded.mentioned_user_ids`,
            })
            .where("diary_entries.user_id", "=", user.id),
        )
        .execute();
      return false;
    });
    if (forbidden) return jsonError("この操作はできません", 403);
    return jsonOk({});
  });
}
