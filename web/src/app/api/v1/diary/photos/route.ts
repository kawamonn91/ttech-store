import { sql } from "kysely";
import { asDiaryUser, created, withDiaryUser } from "@/lib/diary-api";
import { isUuid } from "@/lib/db";
import { jsonError } from "@/lib/http";
import { mediaKey, putObject } from "@/lib/r2";

const MAX_BYTES = 10 * 1024 * 1024;
const TYPES: Record<string, { ext: string; magic: number[] }> = {
  "image/jpeg": { ext: "jpg", magic: [0xff, 0xd8, 0xff] },
  "image/png": { ext: "png", magic: [0x89, 0x50, 0x4e, 0x47] },
};

/**
 * 投稿に付ける写真を上げる(本文は画像そのもの)。置き場は diary/<自分のID>/<entry_id>.<拡張子>。
 * フォルダはログイン中のユーザーで決める(アプリから受け取らない)。
 */
export async function POST(request: Request) {
  return withDiaryUser(request, async (user) => {
    const entryId = new URL(request.url).searchParams.get("entry_id") ?? "";
    if (!isUuid(entryId)) return jsonError("entry_id が正しくありません", 400);
    const type = TYPES[(request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()];
    if (!type) return jsonError("写真は JPEG か PNG にしてください", 400);
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return jsonError("写真は10MB以下にしてください", 400);
    const body = Buffer.from(await request.arrayBuffer());
    if (body.length === 0 || body.length > MAX_BYTES) return jsonError("写真は10MB以下にしてください", 400);
    if (!type.magic.every((b, i) => body[i] === b)) return jsonError("写真は JPEG か PNG にしてください", 400);

    // BAN 中の人は上げられない(投稿もできないので、置き場だけ埋まるのを防ぐ)
    const banned = await asDiaryUser(user, async (trx) => Boolean((await trx.selectFrom("profiles").select("banned_at").where("id", "=", user.id).executeTakeFirst())?.banned_at));
    if (banned) return jsonError("この操作はできません", 403);

    const path = `diary/${user.id}/${entryId.toLowerCase()}.${type.ext}`;
    await putObject(mediaKey("diary-media", path), body, Object.keys(TYPES).find((k) => TYPES[k] === type)!);
    return created({ path });
  });
}
