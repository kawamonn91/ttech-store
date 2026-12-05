"use client";

import { createAuthClient } from "better-auth/react";

/** ブラウザのログイン(Better Auth。Cookie)。サーバーは同じオリジンの /api/auth */
export const authClient = createAuthClient(typeof window === "undefined" ? {} : { baseURL: window.location.origin });

type Json = Record<string, unknown>;
export type CompatResult<T = Json> = { ok: true; data: T } | { ok: false; status: number; message: string };

/** /api/v1/auth/*(GoTrue と同じ形の API)を Cookie で呼ぶ。失敗は利用者向けの文言(msg)にする */
async function compat<T = Json>(path: string, init: { method?: string; body?: unknown } = {}): Promise<CompatResult<T>> {
  try {
    const res = await fetch(`/api/v1/auth/${path}`, {
      method: init.method ?? "POST",
      credentials: "same-origin",
      headers: init.body === undefined ? undefined : { "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const json = (await res.json().catch(() => ({}))) as Json;
    if (!res.ok) return { ok: false, status: res.status, message: typeof json.msg === "string" ? json.msg : "通信に失敗しました" };
    return { ok: true, data: json as T };
  } catch {
    return { ok: false, status: 0, message: "通信に失敗しました。ネットワーク接続を確認してください" };
  }
}

interface FactorInfo {
  id: string;
  status: "verified" | "unverified";
}

/** ログイン中なら、確認済みの TOTP と、このセッションが2段階認証済みか。未ログインは null */
export async function mfaState(): Promise<{ factor: FactorInfo | null; aal: "aal1" | "aal2" } | null> {
  const r = await compat<{ factors?: FactorInfo[]; aal?: "aal1" | "aal2" }>("user", { method: "GET" });
  if (!r.ok) return null;
  return { factor: (r.data.factors ?? []).find((f) => f.status === "verified") ?? null, aal: r.data.aal ?? "aal1" };
}

/** TOTP の登録を始める(QR コードは SVG の data URL) */
export function startTotpEnrollment() {
  return compat<{ id: string; totp: { qr_code: string; secret: string; uri: string } }>("factors", { body: { factor_type: "totp" } });
}

/** challenge → verify。成功するとこのセッションが2段階認証済み(aal2)になる */
export async function verifyTotp(factorId: string, code: string): Promise<CompatResult> {
  const challenge = await compat<{ id: string }>(`factors/${factorId}/challenge`, { body: {} });
  if (!challenge.ok) return challenge;
  return compat(`factors/${factorId}/verify`, { body: { challenge_id: challenge.data.id, code } });
}

export function removeTotp(factorId: string) {
  return compat(`factors/${factorId}`, { method: "DELETE" });
}
