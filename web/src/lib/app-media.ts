import { DEVELOPER_LIMITS } from "./app-rules";
import type { Db } from "./db";
import { ImageError, processImage } from "./images";
import { deleteObject, mediaKey, putObject } from "./r2";

// アプリのアイコン・スクリーンショットの保存と削除(開発者・管理者の両方から使う)。
// 画像は R2 の media/app-media/<パス> に置き、DB の apps.icon_path / screenshots にはパスだけを入れる。
// 呼び出し側で、アプリを触ってよいか(所有者・管理者)と、停止中でないかを確かめてから呼ぶ。

type MediaApp = { id: string; icon_path: string | null; screenshots: string[] | null };
type Failure = { error: string; status: number };

/** 画像を検査して PNG に作り直し、R2 に置いて、アプリの icon_path / screenshots を更新する */
export async function addAppMedia(trx: Db, app: MediaApp, kind: "icon" | "screenshot", file: File): Promise<{ path: string } | Failure> {
  if (file.size > DEVELOPER_LIMITS.maxImageBytes) {
    return { error: `画像は ${DEVELOPER_LIMITS.maxImageBytes / 1024 / 1024}MB 以下にしてください`, status: 413 };
  }
  const screenshots = app.screenshots ?? [];
  if (kind === "screenshot" && screenshots.length >= DEVELOPER_LIMITS.maxScreenshots) {
    return { error: `スクリーンショットは最大${DEVELOPER_LIMITS.maxScreenshots}枚までです`, status: 409 };
  }

  let png: Buffer;
  try {
    png = await processImage(Buffer.from(await file.arrayBuffer()), kind);
  } catch (e) {
    if (e instanceof ImageError) return { error: e.message, status: 400 };
    throw e;
  }

  const path = `${app.id}/${kind}-${Date.now()}.png`;
  await putObject(mediaKey("app-media", path), png, "image/png");

  const patch = kind === "icon" ? { icon_path: path } : { screenshots: [...screenshots, path] };
  try {
    await trx.updateTable("apps").set(patch).where("id", "=", app.id).execute();
  } catch (error) {
    await deleteObject(mediaKey("app-media", path)).catch(() => {});
    throw error;
  }
  // 置き換えられた古いアイコンは消す(失敗しても構わない。Supabase Storage にだけある古いものは、フェーズ6でまとめて消える)
  const old = app.icon_path;
  if (kind === "icon" && old && old !== path && old.startsWith(`${app.id}/`)) await deleteObject(mediaKey("app-media", old)).catch(() => {});
  return { path };
}

/** スクリーンショットを1枚外し、R2 からも消す(そのアプリのフォルダにあり、登録されているものだけ) */
export async function removeScreenshot(trx: Db, app: MediaApp, path: string): Promise<{ ok: true } | Failure> {
  const screenshots = app.screenshots ?? [];
  if (!path.startsWith(`${app.id}/`) || !screenshots.includes(path)) return { error: "画像が見つかりません", status: 404 };
  await trx.updateTable("apps").set({ screenshots: screenshots.filter((p) => p !== path) }).where("id", "=", app.id).execute();
  await deleteObject(mediaKey("app-media", path)).catch(() => {});
  return { ok: true };
}
