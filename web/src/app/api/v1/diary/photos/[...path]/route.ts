import { withDb } from "@/lib/db";
import { withDiaryUser } from "@/lib/diary-api";
import { jsonError } from "@/lib/http";
import { getObject, mediaKey } from "@/lib/r2";
import { diaryEntryVisibleTo } from "@/lib/authz";

const SEGMENT = /^[A-Za-z0-9._-]+$/;
const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

/**
 * 投稿の写真を返す。見える投稿(authz.ts の diaryEntryVisibleTo)に付いている写真か、
 * 自分のフォルダの写真(投稿前のプレビュー)だけ。それ以外と、無い写真は 404。
 */
export async function GET(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  return withDiaryUser(request, async (user) => {
    const { path } = await params;
    const notFound = () => jsonError("写真が見つかりません", 404);
    if (path.length !== 3 || path[0] !== "diary" || !path.every((s) => SEGMENT.test(s) && s !== "." && s !== "..")) return notFound();
    const joined = path.join("/");
    const type = TYPES[joined.split(".").pop()?.toLowerCase() ?? ""];
    if (!type) return notFound();

    const mine = joined.startsWith(`diary/${user.id}/`);
    if (!mine) {
      const visible = await withDb((trx) => trx.selectFrom("diary_entries").select("id").where("photo_path", "=", joined).where(diaryEntryVisibleTo(user.id)).limit(1).executeTakeFirst());
      if (!visible) return notFound();
    }

    const headers = { "Content-Type": type, "Cache-Control": "private, max-age=300" };
    const obj = await getObject(mediaKey("diary-media", joined));
    if (obj) return new Response(obj.body, { headers });
    return notFound();
  });
}
