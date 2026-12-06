import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { readLocalEnv } from "../../support/env";
import { api, fixtures, resetFixtures } from "../../support/http";

beforeAll(async () => {
  await resetFixtures();
});

const env = readLocalEnv();
const sign = (raw: string) => createHmac("sha256", env.SCAN_WEBHOOK_SECRET).update(raw).digest("hex");

describe("内部 API", () => {
  it("検査結果の通知: 署名が違えば 401、正しければ状態が変わる", async () => {
    const fx = fixtures();
    // 検査の結果を受け取れるのは「アップロード済み」のリリース。開発者の流れで1つ作る
    const created = await api(`/api/developer/apps/${fx.apps.published.id}/releases`, { method: "POST", persona: "dev1", via: "cookie", body: { releaseNotes: "" } });
    expect(created.status).toBe(200);
    const id = created.json.releaseId as string;

    const raw = JSON.stringify({ error: "テストの検査エラー" });
    const bad = await api(`/api/internal/releases/${id}/scan`, { method: "POST", body: raw, headers: { "Content-Type": "application/json", "x-signature": "00".repeat(32) } });
    expect(bad.status).toBe(401);

    const ok = await api(`/api/internal/releases/${id}/scan`, { method: "POST", body: raw, headers: { "Content-Type": "application/json", "x-signature": sign(raw) } });
    expect(ok.status).toBe(200);
    expect(ok.json.status).toBe("rejected");
  });

  it("運営への通知: 共有シークレットが違えば 401", async () => {
    const body = { kind: "diary_report", id: fixtures().reports.diaryReportId };
    expect((await api("/api/internal/notify", { method: "POST", body, headers: { "x-notify-secret": "wrong" } })).status).toBe(401);
    // 正しいシークレットなら 200(テストの Web はメールを送らず、MAIL_SINK_FILE に貯める)。
    // この口はフェーズ6 まで、本番の DB の古いトリガーから呼ばれる可能性があるので残している
    expect((await api("/api/internal/notify", { method: "POST", body, headers: { "x-notify-secret": env.NOTIFY_WEBHOOK_SECRET } })).status).toBe(200);
  });
});
