import { asDiaryUser, withDiaryUser } from "@/lib/diary-api";
import { env } from "@/lib/env";
import { jsonError } from "@/lib/http";
import { getObject, mediaKey } from "@/lib/r2";

const SEGMENT = /^[A-Za-z0-9._-]+$/;
const TYPES: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png" };

/**
 * 投稿の写真を返す。見える投稿(RLS で読める diary_entries)に付いている写真か、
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
      const visible = await asDiaryUser(user, (trx) => trx.selectFrom("diary_entries").select("id").where("photo_path", "=", joined).limit(1).executeTakeFirst());
      if (!visible) return notFound();
    }

    const headers = { "Content-Type": type, "Cache-Control": "private, max-age=300" };
    const obj = await getObject(mediaKey("diary-media", joined));
    if (obj) return new Response(obj.body, { headers });
    // 移行の途中の戻り道(R2 に複製する前の写真)。フェーズ6で消す
    const key = env.supabaseServiceRoleKey();
    const legacy = await fetch(`${env.supabaseUrl()}/storage/v1/object/diary-media/${joined}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
    if (legacy.ok && legacy.body) return new Response(legacy.body, { headers });
    return notFound();
  });
}
