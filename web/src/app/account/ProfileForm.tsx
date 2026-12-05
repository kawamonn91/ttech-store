"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function ProfileForm({ initialName }: { initialName: string }) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    const res = await fetch("/api/account/profile", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ display_name: name }),
    }).catch(() => null);
    setBusy(false);
    if (res?.status === 401) {
      setError("ログインし直してください");
      return;
    }
    if (!res?.ok) {
      setError(res?.status === 400 ? "ユーザーネームは1〜60文字で入力してください" : "保存に失敗しました");
      return;
    }
    setMessage("保存しました");
    router.refresh();
  }

  return (
    <form onSubmit={save} className="flex items-end gap-2">
      <label className="flex-1">
        <span className="mb-1 block text-xs text-muted">ユーザーネーム</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          className="w-full rounded-xl border border-border bg-surface px-4 py-2"
        />
      </label>
      <button disabled={busy} className="rounded-xl bg-brand px-4 py-2 font-semibold text-brand-foreground disabled:opacity-60">
        保存
      </button>
      {message && <span className="text-sm text-brand">{message}</span>}
      {error && <span className="text-sm text-danger">{error}</span>}
    </form>
  );
}
