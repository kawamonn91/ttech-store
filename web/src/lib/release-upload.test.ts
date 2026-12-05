import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { apkKey, uploadKey } from "./r2";
import { finalizeUploadedRelease } from "./release-upload";

function makeFakeSvc(claimed: boolean) {
  const updateCalls: Array<Record<string, unknown>> = [];
  const chain = {
    update(payload: Record<string, unknown>) {
      updateCalls.push(payload);
      return chain;
    },
    eq() {
      return chain;
    },
    select() {
      return chain;
    },
    async maybeSingle() {
      return { data: claimed ? { id: "rel-1" } : null, error: null };
    },
  };
  return {
    svc: { from: () => chain } as unknown as SupabaseClient,
    updateCalls,
  };
}

describe("finalizeUploadedRelease", () => {
  const appId = "app-1";
  const releaseId = "rel-1";
  const fromKey = uploadKey(appId, releaseId);
  const toKey = apkKey(appId, releaseId);

  it("すでに apkKey へ確定済みのリリースに対する二重 POST は 409 を返し、確定済み APK を削除しない", async () => {
    const { svc } = makeFakeSvc(true);
    const deleteObject = vi.fn(async () => {});
    const copyObject = vi.fn(async () => true);
    const res = await finalizeUploadedRelease(
      svc,
      { id: releaseId, app_id: appId, apk_key: toKey, status: "uploaded" },
      {
        headObject: vi.fn(async () => ({ size: 1024 })),
        copyObject,
        deleteObject,
        dispatchScan: vi.fn(async () => ({ dispatched: true as const })),
      },
    );
    expect(res.status).toBe(409);
    expect(copyObject).not.toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
  });

  it("コピー後にサイズが上限を超えていた場合(TOCTOU)、コピー先とアップロード元を両方削除して 413 を返す", async () => {
    const { svc } = makeFakeSvc(true);
    const deleteObject = vi.fn(async () => {});
    const headObject = vi
      .fn()
      .mockResolvedValueOnce({ size: 100 }) // copy 前
      .mockResolvedValueOnce({ size: 500 }); // copy 後に上限超過
    const res = await finalizeUploadedRelease(
      svc,
      { id: releaseId, app_id: appId, apk_key: fromKey, status: "uploaded" },
      {
        headObject,
        copyObject: vi.fn(async () => true),
        deleteObject,
        dispatchScan: vi.fn(async () => ({ dispatched: true as const })),
        maxApkBytes: 200,
      },
    );
    expect(res.status).toBe(413);
    expect(deleteObject).toHaveBeenCalledWith(toKey);
    expect(deleteObject).toHaveBeenCalledWith(fromKey);
  });

  it("並行二重 POST で DB の原子的更新に負けた場合は 409 を返し、toKey を削除せず検査も重複起動しない", async () => {
    const { svc } = makeFakeSvc(false);
    const deleteObject = vi.fn(async () => {});
    const dispatchScan = vi.fn(async () => ({ dispatched: true as const }));
    const res = await finalizeUploadedRelease(
      svc,
      { id: releaseId, app_id: appId, apk_key: fromKey, status: "uploaded" },
      {
        headObject: vi.fn(async () => ({ size: 1024 })),
        copyObject: vi.fn(async () => true),
        deleteObject,
        dispatchScan,
      },
    );
    expect(res.status).toBe(409);
    expect(deleteObject).not.toHaveBeenCalled();
    expect(dispatchScan).not.toHaveBeenCalled();
  });

  it("正常時は uploadKey のみ削除し、apkKey でスキャンを起動する", async () => {
    const { svc } = makeFakeSvc(true);
    const deleteObject = vi.fn(async () => {});
    const dispatchScan = vi.fn(async () => ({ dispatched: true as const }));
    const res = await finalizeUploadedRelease(
      svc,
      { id: releaseId, app_id: appId, apk_key: fromKey, status: "uploaded" },
      {
        headObject: vi.fn(async () => ({ size: 2048 })),
        copyObject: vi.fn(async () => true),
        deleteObject,
        dispatchScan,
      },
    );
    expect(res.status).toBe(200);
    expect(deleteObject).toHaveBeenCalledTimes(1);
    expect(deleteObject).toHaveBeenCalledWith(fromKey);
    expect(dispatchScan).toHaveBeenCalledWith(releaseId, toKey);
  });
});
