"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { DEVELOPER_LIMITS } from "@/lib/app-rules";
import { callApi } from "@/lib/client-api";

const MAX_BYTES = DEVELOPER_LIMITS.maxImageBytes;
const MAX_IMAGE_MB = MAX_BYTES / 1024 / 1024;
const ALLOWED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export interface MediaScreenshotItem {
  path: string;
  url: string;
}

/** アイコンとスクリーンショットの管理 UI（管理コンソール・開発者ポータル共通） */
export function AppMediaManager({
  endpoint,
  iconUrl,
  screenshots,
  disabled = false,
}: {
  endpoint: string;
  iconUrl: string | null;
  screenshots: MediaScreenshotItem[];
  disabled?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(kind: "icon" | "screenshot", file: File | undefined) {
    if (!file) return;
    setError(null);
    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      setError("PNG / JPEG / WebP の画像を選んでください");
      return;
    }
    if (file.size > MAX_BYTES) {
      setError(`画像は${MAX_IMAGE_MB}MB以下にしてください`);
      return;
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.set("kind", kind);
      form.set("file", file);
      const res = await callApi(endpoint, { method: "POST", body: form, fallbackError: "アップロードに失敗しました" });
      if (!res.ok) setError(res.error);
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function remove(path: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await callApi(endpoint, { method: "DELETE", json: { path }, fallbackError: "削除に失敗しました" });
      if (!res.ok) setError(res.error);
      else router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const pick = "cursor-pointer rounded-full border border-border bg-surface px-3 py-1.5 text-xs font-semibold hover:border-brand";
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        {iconUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={iconUrl} alt="アイコン" className="h-16 w-16 rounded-2xl border border-border object-cover" />
        ) : (
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl border border-dashed border-border text-xs text-muted">未設定</div>
        )}
        <label className={pick}>
          {iconUrl ? "アイコンを変更" : "アイコンを選ぶ"}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            disabled={busy || disabled}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              void upload("icon", file);
            }}
          />
        </label>
        <p className="text-xs text-muted">512×512 推奨(PNG・JPEG・WebP、{MAX_IMAGE_MB}MBまで)</p>
      </div>

      <div>
        <div className="flex flex-wrap gap-3">
          {screenshots.map((s) => (
            <div key={s.path} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={s.url} alt="スクリーンショット" className="h-40 rounded-lg border border-border object-cover" />
              <button
                type="button"
                disabled={busy || disabled}
                aria-label="この画像を削除"
                onClick={() => void remove(s.path)}
                className="absolute right-1 top-1 rounded-full bg-black/60 px-2 text-xs text-white"
              >
                ×
              </button>
            </div>
          ))}
        </div>
        <label className={`${pick} mt-3 inline-block`}>
          スクリーンショットを追加({screenshots.length}/{DEVELOPER_LIMITS.maxScreenshots})
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            hidden
            disabled={busy || disabled || screenshots.length >= DEVELOPER_LIMITS.maxScreenshots}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              void upload("screenshot", file);
            }}
          />
        </label>
      </div>
      {busy && <p className="text-sm text-muted">アップロード中…</p>}
      {error && <p className="text-sm text-danger">{error}</p>}
    </div>
  );
}
