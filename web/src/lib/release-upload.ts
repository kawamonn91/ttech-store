import { DEVELOPER_LIMITS } from "./app-rules";
import { asService, withJsonb } from "./db";
import { jsonError, jsonOk } from "./http";
import { apkKey, copyObject, deleteObject, headObject, uploadKey } from "./r2";
import { dispatchScan } from "./scan-dispatch";

export interface FinalizeReleaseDeps {
  headObject: typeof headObject;
  copyObject: typeof copyObject;
  deleteObject: typeof deleteObject;
  dispatchScan: typeof dispatchScan;
  maxApkBytes?: number;
}

const DEFAULT_DEPS: FinalizeReleaseDeps = {
  headObject,
  copyObject,
  deleteObject,
  dispatchScan,
  maxApkBytes: DEVELOPER_LIMITS.maxApkBytes,
};

/**
 * 開発者・管理者共通の APK アップロード確定処理。
 * - 常に uploadKey(appId, releaseId) → apkKey(appId, releaseId) を明示し、二重 POST で確定済み apkKey を誤削除しない。
 * - copyObject 後にコピー先(toKey)のサイズを再検査し、署名付き URL による差し替え TOCTOU を防ぐ。
 * - DB 更新は `WHERE id = $1 AND status = 'uploaded' AND apk_key = $fromKey` で原子的に奪い合いを解決する。
 */
export async function finalizeUploadedRelease(
  release: { id: string; app_id: string; apk_key: string; status: string },
  deps: FinalizeReleaseDeps = DEFAULT_DEPS,
): Promise<Response> {
  const maxBytes = deps.maxApkBytes ?? DEVELOPER_LIMITS.maxApkBytes;
  const fromKey = uploadKey(release.app_id, release.id);
  const toKey = apkKey(release.app_id, release.id);

  if (release.status !== "uploaded" || release.apk_key !== fromKey) {
    return jsonError("このリリースは、すでに検査に進んでいます", 409);
  }

  const uploadHead = await deps.headObject(fromKey);
  if (!uploadHead) {
    return jsonError("APKのアップロードを確認できません。アップロードが終わってから、もう一度お試しください", 409);
  }
  if (uploadHead.size > maxBytes) {
    await deps.deleteObject(fromKey).catch(() => {});
    const reason = `APKが大きすぎます(上限 ${maxBytes / 1024 / 1024}MB)`;
    await rejectUpload(release.id, fromKey, reason);
    return jsonError(reason, 413);
  }

  // 署名付き URL は uploadKey にしか書き込めないため、検査・公開用の apkKey へ複製してから最終サイズを検証する
  if (!(await deps.copyObject(fromKey, toKey))) {
    return jsonError("APKのアップロードを確認できません", 409);
  }

  const finalHead = await deps.headObject(toKey);
  if (!finalHead) {
    return jsonError("APKの複製を確認できませんでした", 500);
  }
  if (finalHead.size > maxBytes) {
    await deps.deleteObject(toKey).catch(() => {});
    await deps.deleteObject(fromKey).catch(() => {});
    const reason = `APKが大きすぎます(上限 ${maxBytes / 1024 / 1024}MB)`;
    await rejectUpload(release.id, fromKey, reason);
    return jsonError(reason, 413);
  }

  // 並行二重 POST の競合を防ぐため、apk_key がまだ fromKey の行だけ原子的に確定させる
  const claimed = await asService((trx) =>
    trx
      .updateTable("app_releases")
      .set({ apk_key: toKey, apk_size: finalHead.size })
      .where("id", "=", release.id)
      .where("status", "=", "uploaded")
      .where("apk_key", "=", fromKey)
      .returning("id")
      .executeTakeFirst(),
  );
  if (!claimed) {
    return jsonError("このリリースは、すでに検査に進んでいます", 409);
  }

  // 削除するのは常に uploadKey（fromKey）のみ。確定済みの toKey は絶対に消さない
  await deps.deleteObject(fromKey).catch((e) => console.warn("アップロード先の削除に失敗しました:", e instanceof Error ? e.message : e));

  const result = await deps.dispatchScan(release.id, toKey);
  if ("error" in result) return jsonError(result.error, result.status);
  return jsonOk(result);
}

/** 大きすぎる APK のリリースを却下する(まだ確定していない行だけ) */
async function rejectUpload(releaseId: string, fromKey: string, reason: string): Promise<void> {
  await asService((trx) =>
    trx
      .updateTable("app_releases")
      .set(withJsonb({ status: "rejected" as const, scan_result: { error: reason } }))
      .where("id", "=", releaseId)
      .where("status", "=", "uploaded")
      .where("apk_key", "=", fromKey)
      .execute(),
  );
}
