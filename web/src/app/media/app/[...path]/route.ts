import { env } from "@/lib/env";
import { getObject, mediaKey } from "@/lib/r2";

const SEGMENT = /^[A-Za-z0-9._-]+$/;
const TYPES: Record<string, string> = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };

/**
 * アプリのアイコン・スクリーンショットを R2 から返す。パスには作成時刻が入っていて中身は変わらないので、
 * 長くキャッシュさせる。R2 に無ければ(移行の途中)、Supabase Storage から返す。この戻り道はフェーズ6で消す。
 */
export async function GET(_request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  if (path.length < 2 || path.length > 4 || !path.every((s) => SEGMENT.test(s) && s !== "." && s !== "..")) {
    return new Response("Not Found", { status: 404 });
  }
  const joined = path.join("/");
  const ext = joined.split(".").pop()?.toLowerCase() ?? "";
  const type = TYPES[ext];
  if (!type) return new Response("Not Found", { status: 404 });

  const obj = await getObject(mediaKey("app-media", joined));
  if (obj) {
    return new Response(obj.body, { headers: { "Content-Type": type, "Cache-Control": "public, max-age=31536000, immutable" } });
  }
  // 移行の途中の戻り道(フェーズ6で削除)
  const legacy = await fetch(`${env.supabaseUrl()}/storage/v1/object/public/app-media/${joined}`);
  if (legacy.ok && legacy.body) {
    return new Response(legacy.body, { headers: { "Content-Type": type, "Cache-Control": "public, max-age=300" } });
  }
  return new Response("Not Found", { status: 404 });
}
