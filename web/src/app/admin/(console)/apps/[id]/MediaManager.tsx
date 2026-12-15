"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DEVELOPER_LIMITS } from "@/lib/app-rules";
import { callApi } from "@/lib/client-api";

// 大きさの上限は開発者と同じ(サーバーでも確かめる)
const MAX_BYTES = DEVELOPER_LIMITS.maxImageBytes;

/** 画像をサーバー(/api/admin/apps/:id/media)に送り、開発者と同じ検査を通して保存する */
export function MediaManager({
  appId,
  iconUrl,
  screenshots,
}: {
  appId: string;
  iconUrl: string | null;
  screenshots: { path: string; url: string }[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function upload(file: File, kind: "icon" | "screenshot") {
    setError(null);
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return setError("PNG / JPEG / WebP の画像を選んでください");
    if (file.size > MAX_BYTES) return setError(`画像は${MAX_BYTES / 1024 / 1024}MB以下にしてください`);
    setBusy(true);
    try {
      const form = new FormData();
      form.set("kind", kind);
      form.set("file", file);
      const res = await callApi(`/api/admin/apps/${appId}/media`, { method: "POST", body: form, fallbackError: "保存に失敗しました" });
      if (!res.ok) return setError(res.error);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove(path: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await callApi(`/api/admin/apps/${appId}/media`, { method: "DELETE", json: { path }, fallbackError: "削除に失敗しました" });
      if (!res.ok) return setError(res.error);
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const pick = "cursor-pointer rounded-full border border-border bg-surface px-4 py-1.5 text-sm font-semibold";
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        {iconUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={iconUrl} alt="アイコン" className="h-20 w-20 rounded-2xl object-cover" />
        ) : (
          <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-border text-xs text-muted">未設定</div>
        )}
        <label className={pick}>
          アイコンを選ぶ(512×512 推奨)
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              if (file) void upload(file, "icon");
            }}
          />
        </label>
      </div>

      <div className="flex flex-wrap gap-3">
        {screenshots.map((s) => (
          <div key={s.path} className="relative">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={s.url} alt="スクリーンショット" className="h-48 rounded-xl border border-border" />
            <button
              className="absolute right-1 top-1 rounded-full bg-black/60 px-2 text-sm text-white"
              aria-label="削除"
              onClick={() => remove(s.path)}
            >
              ×
            </button>
          </div>
        ))}
      </div>
      <label className={pick + " inline-block"}>
        スクリーンショットを追加(最大8枚)
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.currentTarget.value = "";
            if (file) void upload(file, "screenshot");
          }}
        />
      </label>
      {busy && <p className="text-sm text-muted">アップロード中…</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
