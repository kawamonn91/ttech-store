import sharp from "sharp";
import { created, withDiaryUser } from "@/lib/diary-api";
import { isUuid, withDb } from "@/lib/db";
import { jsonError } from "@/lib/http";
import { mediaKey, putObject } from "@/lib/r2";

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 40_000_000;
const TYPES: Record<string, { ext: "jpg" | "png"; mime: string; magic: number[] }> = {
  "image/jpeg": { ext: "jpg", mime: "image/jpeg", magic: [0xff, 0xd8, 0xff] },
  "image/png": { ext: "png", mime: "image/png", magic: [0x89, 0x50, 0x4e, 0x47] },
};

/** ストリームを上限バイト数で打ち切って読み込む（Content-Length 無しのチャンク送信によるメモリ枯渇を防ぐ） */
async function readBounded(request: Request, maxBytes: number): Promise<Buffer | null> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

/**
 * 投稿に付ける写真を上げる(本文は画像そのもの)。置き場は diary/<自分のID>/<entry_id>.<拡張子>。
 * フォルダはログイン中のユーザーで決める(アプリから受け取らない)。
 * EXIF/GPS 等のメタデータを除去し、向きを正規化してから保存する。
 */
export async function POST(request: Request) {
  return withDiaryUser(request, async (user) => {
    const entryId = new URL(request.url).searchParams.get("entry_id") ?? "";
    if (!isUuid(entryId)) return jsonError("entry_id が正しくありません", 400);
    const type = TYPES[(request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()];
    if (!type) return jsonError("写真は JPEG か PNG にしてください", 400);
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return jsonError("写真は10MB以下にしてください", 400);
    const raw = await readBounded(request, MAX_BYTES);
    if (!raw || raw.length === 0 || raw.length > MAX_BYTES) return jsonError("写真は10MB以下にしてください", 400);
    if (!type.magic.every((b, i) => raw[i] === b)) return jsonError("写真は JPEG か PNG にしてください", 400);

    // BAN 中の人は上げられない(投稿もできないので、置き場だけ埋まるのを防ぐ)
    const banned = await withDb(async (trx) => Boolean((await trx.selectFrom("profiles").select("banned_at").where("id", "=", user.id).executeTakeFirst())?.banned_at));
    if (banned) return jsonError("この操作はできません", 403);

    // sharp で再エンコードして EXIF/GPS メタデータを完全除去しつつ、スマホ写真の向きを反映する
    let sanitized: Buffer;
    try {
      const img = sharp(raw, { limitInputPixels: MAX_PIXELS }).rotate();
      sanitized = type.ext === "jpg" ? await img.jpeg({ quality: 88 }).toBuffer() : await img.png().toBuffer();
    } catch {
      return jsonError("写真は JPEG か PNG にしてください", 400);
    }

    const path = `diary/${user.id}/${entryId.toLowerCase()}.${type.ext}`;
    await putObject(mediaKey("diary-media", path), sanitized, type.mime);
    return created({ path });
  });
}
